#!/usr/bin/env python3
"""Soukromý most pro TV. Nastav TV_IP. Jen pro důvěryhodnou LAN."""
import os, argparse, base64, hashlib, http.client, ipaddress, json, re, secrets, selectors, shutil, socket, subprocess, threading, time
from concurrent.futures import Future,wait
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs,urlencode

BIND='0.0.0.0'
UPSTREAM=('zmrd-haus',3010)
# One paired TV per bridge. Never accept device identity or sharing flags from the client.
SCREEN='zmrdSamsungJ6200'
paths={}
path_expiry_floor=0.0
internal='/'+secrets.token_urlsafe(27)+'/'
lock=threading.Lock()
slots=threading.BoundedSemaphore(2)
MUX_START_TIMEOUT=12
MUX_IDLE_TIMEOUT=45
CHECK_TIMEOUT=4
CHECK_MAX_BYTES=16385
def remember(url,fmt=None):
    global path_expiry_floor
    if not re.fullmatch(r'/(?:companion/(?:videoplayback|sabr)|videoplayback)\?[^\s#]+',url):return ''
    name=secrets.token_urlsafe(18)
    with lock:
        now=time.monotonic()
        if len(paths)>=4096 and now>=path_expiry_floor:
            # Access order differs from expiry order; discard expired entries first.
            for key in [key for key,entry in paths.items() if entry[1]<=now]:paths.pop(key,None)
            path_expiry_floor=min((entry[1] for entry in paths.values()),default=now+3600)
        while len(paths)>=4096:paths.pop(next(iter(paths)))
        expiry=now+3600
        paths[name]=(url,expiry,fmt or {})
        if not path_expiry_floor or expiry<path_expiry_floor:path_expiry_floor=expiry
    return '/media/'+name
def lookup_entry(name):
    with lock:
        entry=paths.get(name)
        if not entry or entry[1]<=time.monotonic():return None
        # Keep recently used links when new stream metadata fills the cache,
        # without extending their lifetime or reviving an evicted entry.
        if name in paths:paths[name]=paths.pop(name)
        return entry
def lookup(name):
    entry=lookup_entry(name)
    return entry[0] if entry else None
def copy_available(source,target,idle_timeout=None):
    # Deliver the bytes already available instead of waiting for a full 64 KiB block.
    readiness=selectors.DefaultSelector() if idle_timeout is not None else None
    try:
        if readiness:readiness.register(source,selectors.EVENT_READ)
        while True:
            if readiness and not readiness.select(idle_timeout):return
            data=source.read1(65536)
            if not data:return
            target.write(data)
    finally:
        if readiness:readiness.close()
def mux_headers(handler):
    handler.send_response(200)
    handler.send_header('Content-Type','video/mp2t')
    handler.send_header('Connection','close')
    handler.end_headers()
    handler.started=True

def first_mux_bytes(source):
    with selectors.DefaultSelector() as readiness:
        readiness.register(source,selectors.EVENT_READ)
        if not readiness.select(MUX_START_TIMEOUT):
            raise TimeoutError('No MPEG-TS data from FFmpeg')
        return source.read1(65536)

def check_tubehaus():
    # Use the configured account; return only a coarse health result to the TV.
    deadline=time.monotonic()+CHECK_TIMEOUT
    conn=http.client.HTTPConnection(*UPSTREAM,timeout=CHECK_TIMEOUT)
    try:
        conn.request('GET','/api/p/auth/me',headers={'Authorization':auth,'Accept-Encoding':'identity'})
        remaining=deadline-time.monotonic()
        if remaining<=0:raise TimeoutError('TubeHaus check timed out')
        response,upstream_socket=read_bounded_headers(conn,remaining)
        if response.status in (401,403):return 'account'
        if response.status!=200:return 'unavailable'
        remaining=deadline-time.monotonic()
        if remaining<=0:raise TimeoutError('TubeHaus check timed out')
        data=json.loads(read_bounded_body(response,CHECK_MAX_BYTES,remaining,upstream_socket))
        if isinstance(data,dict) and isinstance(data.get('user'),str) and data['user'] and data['user']==account_user:
            return 'ready'
        return 'account'
    except (OSError,http.client.HTTPException,ValueError,RecursionError):
        return 'unavailable'
    finally:conn.close()

TV_CATALOG_ROOT='tizen://dir/tube-bridge/'
TV_SAVED_PLAYLIST_VIEW=re.compile(re.escape(TV_CATALOG_ROOT)+r'(music|video)/playlist/[A-Za-z0-9_-]{1,128}')
TV_CATALOG_PAGE=28
TV_CATALOG_LIMIT=10000
TV_CATALOG_TTL=15
TV_CATALOG_VIEWS=4
CATALOG_BODY_TIMEOUT=5
CATALOG_HEADER_TIMEOUT=5
CATALOG_MAX_BYTES=4000000
RESPONSE_BODY_TIMEOUT=10
RESPONSE_HEADER_TIMEOUT=45
RESPONSE_MAX_BYTES=12000000
TV_QUEUE_BLOCK=50
TV_QUEUE_LIMIT=4
TV_QUEUE_TTL=3600
tv_queues={}
tv_queue_lock=threading.Lock()

class CatalogRequestError(ValueError):
    pass

class CatalogBusy(OSError):
    pass

class TvCatalog:
    """Short account-local snapshots shared by paging and queue startup."""
    def __init__(self,now=time.monotonic):
        self.now=now
        self.lock=threading.Lock()
        self.slots=threading.BoundedSemaphore(2)
        self.followers=threading.BoundedSemaphore(2)
        self.cache={}
        self.inflight={}

    def rows(self,view,fetch,tracks_only=False):
        key=parse_tv_catalog(view,tracks_only)
        with self.lock:
            now=self.now()
            for old in [k for k,entry in self.cache.items() if entry[0]<=now]:del self.cache[old]
            if key in self.cache:
                self.cache[key]=self.cache.pop(key)
                return self.cache[key][1]
            pending=self.inflight.get(key)
            if pending is not None:
                if not self.followers.acquire(False):raise CatalogBusy()
            else:
                if not self.slots.acquire(False):raise CatalogBusy()
                self.inflight[key]=Future()
        if pending is not None:
            try:
                if not wait((pending,),timeout=11).done:raise CatalogBusy()
                return pending.result()
            finally:self.followers.release()

        try:
            result=tv_catalog_rows(key,fetch)
        except Exception as exc:
            with self.lock:
                self.inflight.pop(key).set_exception(exc)
                self.slots.release()
            raise
        with self.lock:
            while len(self.cache)>=TV_CATALOG_VIEWS:self.cache.pop(next(iter(self.cache)))
            self.cache[key]=(self.now()+TV_CATALOG_TTL,result)
            self.inflight.pop(key).set_result(result)
            self.slots.release()
        return result

tv_catalog=TvCatalog()

def catalog_text(value,limit=200):
    return value.strip()[:limit] if isinstance(value,str) else ''

def catalog_int(value):
    try:return max(0,int(value))
    except (ValueError,TypeError,OverflowError):return 0

def catalog_folder(path,label):
    return {'file':path,'filetype':'directory','label':label}

def tv_playlists(data,kind):
    if not isinstance(data,dict):raise ValueError('Invalid TubeHaus playlist index')
    stored=data.get('playlists')
    if stored is not None and not isinstance(stored,dict):raise ValueError('Invalid TubeHaus playlist index')
    rows=[]
    for identifier,row in (stored or {}).items():
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,128}',identifier) or not isinstance(row,dict):continue
        if (row.get('music') in (True,1,'1','true'))!=(kind=='music'):continue
        label=catalog_text(row.get('title') or row.get('name')) or 'Playlist TubeHaus'
        folder=catalog_folder(TV_CATALOG_ROOT+kind+'/playlist/'+identifier,label)
        cover=catalog_text(row.get('first'))
        if re.fullmatch(r'[A-Za-z0-9_-]{11}',cover):folder['coverId']=cover
        rows.append((catalog_int(row.get('updated')),label.casefold(),identifier,folder))
    rows.sort(key=lambda row:(-row[0],row[1],row[2]))
    return rows

def parse_tv_catalog(view,tracks_only):
    path,sep,query=view.partition('?')
    match=re.fullmatch(re.escape(TV_CATALOG_ROOT)+r'(music|video)(?:/(playlist|likes|recent|feed|trending|search)'
        r'(?:/([A-Za-z0-9_-]{1,128}))?)?',path)
    if not match:raise CatalogRequestError()
    kind,source,pid=match.groups()
    try:params=parse_qs(query,keep_blank_values=True,max_num_fields=1)
    except ValueError:raise CatalogRequestError() from None
    q=catalog_text((params.get('q') or [''])[0],100)
    if (bool(pid)!=(source=='playlist') or bool(sep)!=(source=='search') or
        (sep and (not q or set(params)!={'q'})) or
        (kind=='music' and source in ('feed','trending')) or
        (kind=='video' and source in ('likes','recent'))):
        raise CatalogRequestError()
    if tracks_only and not source:raise CatalogRequestError()
    return kind,source,pid,q

def tv_catalog_rows(key,fetch):
    kind,source,pid,q=key
    if not source:
        path=TV_CATALOG_ROOT+kind
        extras=(('likes','Oblíbené'),('recent','Poslechnout znovu')) if kind=='music' else (
            ('feed','Odběry'),('trending','Trendy'))
        rows=[catalog_folder(path+'/'+name,label) for name,label in extras]
        rows.extend(row[3] for row in tv_playlists(fetch('/api/p/yt/lib'),kind)[:TV_CATALOG_LIMIT-len(rows)])
    else:
        if source=='playlist':
            if not any(row[2]==pid for row in tv_playlists(fetch('/api/p/yt/lib'),kind)):
                return kind,[]
            data=fetch('/api/p/yt/pl?id='+pid)
            items=data.get('items') if isinstance(data,dict) else None
        elif source in ('likes','recent'):
            data=fetch('/api/p/yt/mstate')
            items=(data.get(source) if data.get(source) is not None else []) if isinstance(data,dict) else None
        elif source in ('feed','trending'):
            data=fetch('/api/p/yt/feed' if source=='feed' else '/api/v1/trending?region=CZ')
            items=data.get('items') if isinstance(data,dict) else data
        else:
            data=fetch('/api/p/yt/music/search?'+urlencode({'q':q,'hl':'cs','region':'CZ'}) if kind=='music'
                       else '/api/v1/search?'+urlencode({'type':'video','q':q}))
            items=data.get('songs',data.get('items')) if isinstance(data,dict) else data
        if not isinstance(items,list):raise ValueError('Invalid TubeHaus track list')
        base='tizen://tube/'+kind+'/'+source+('/'+pid if pid else '')+'/play/'
        suffix='?'+urlencode({'q':q}) if q else ''
        occurrences={}
        rows=[]
        for row in items:
            if isinstance(row,str):row={'id':row}
            if not isinstance(row,dict) or row.get('kind') or any(row.get(k) for k in ('live','liveNow','isUpcoming')):continue
            identifier=catalog_text(row.get('id') or row.get('videoId'))
            if not re.fullmatch(r'[A-Za-z0-9_-]{11}',identifier):continue
            occurrence=occurrences.get(identifier,0)
            occurrences[identifier]=occurrence+1
            artist=row.get('artist') or row.get('author')
            if isinstance(artist,list):
                artist=', '.join(catalog_text(name.get('name') if isinstance(name,dict) else name) for name in artist)
            artist=catalog_text(artist)
            rows.append({'file':base+identifier+(f'/{occurrence}' if occurrence else '')+suffix,'filetype':'file',
                'label':catalog_text(row.get('title') or row.get('videoTitle') or row.get('name')) or identifier,
                'artist':[artist] if artist else [],
                'duration':min(604800,catalog_int(row.get('len') or row.get('lengthSeconds') or row.get('duration')))})
            if len(rows)>=TV_CATALOG_LIMIT:break
    return kind,rows

def tv_catalog_page(view,start,fetch,focus=''):
    _,rows=tv_catalog.rows(view,fetch)
    if focus:
        selected=next((i for i,row in enumerate(rows) if row['file']==focus),None)
        if selected is not None:start=(selected//TV_CATALOG_PAGE)*TV_CATALOG_PAGE
    start=min(start,len(rows))
    end=min(len(rows),start+TV_CATALOG_PAGE)
    return {'files':rows[start:end],'limits':{'start':start,'end':end,'total':len(rows)}}

def tv_queue_block(token,kind,items,position,continuation):
    start=(position//TV_QUEUE_BLOCK)*TV_QUEUE_BLOCK
    return {'kind':kind,'queueId':token,'queueStart':start,'queueSize':len(items),
            'queueBlockSize':TV_QUEUE_BLOCK,'position':position-start,'continuation':continuation,
            'items':items[start:start+TV_QUEUE_BLOCK]}

def tv_queue_open(view,file,fetch):
    kind,rows=tv_catalog.rows(view,fetch,tracks_only=True)
    position=next((i for i,row in enumerate(rows) if row['file']==file),-1) if file else 0
    result=tv_queue_snapshot(kind,rows,position)
    if result and result['queueId'] and TV_SAVED_PLAYLIST_VIEW.fullmatch(view):
        result.update(queueOrigin=view,queueOrder=tv_queue_order(rows))
    return result

def tv_queue_order(rows):
    return hashlib.sha256('\n'.join(row['file'] for row in rows).encode('utf-8')).hexdigest()

def tv_queue_resume(view,position,order,fetch):
    if not TV_SAVED_PLAYLIST_VIEW.fullmatch(view):raise CatalogRequestError()
    kind,rows=tv_catalog.rows(view,fetch,tracks_only=True)
    if not 0<=position<len(rows) or tv_queue_order(rows)!=order:return None
    return tv_queue_snapshot(kind,rows,position)

def tv_queue_snapshot(kind,rows,position):
    if not 0<=position<len(rows):return None
    items=[{'id':row['file'].split('/play/',1)[1][:11],'title':row['label'],
            'artist':' / '.join(row['artist']),'duration':row['duration']} for row in rows]
    token=''
    if len(items)>TV_QUEUE_BLOCK:
        token=secrets.token_urlsafe(18)
        with tv_queue_lock:
            now=time.monotonic()
            for expired in [key for key,entry in tv_queues.items() if entry[2]<=now]:del tv_queues[expired]
            while len(tv_queues)>=TV_QUEUE_LIMIT:tv_queues.pop(next(iter(tv_queues)))
            tv_queues[token]=(kind,items,now+TV_QUEUE_TTL)
    return tv_queue_block(token,kind,items,position,False)

def tv_queue_continue(token,position):
    with tv_queue_lock:
        entry=tv_queues.pop(token,None)
        now=time.monotonic()
        if entry is None or entry[2]<=now:return 410,None
        kind,items,_=entry
        if not 0<=position<len(items):
            tv_queues[token]=entry
            return 400,None
        tv_queues[token]=(kind,items,now+TV_QUEUE_TTL)
    return 200,tv_queue_block(token,kind,items,position,True)

def arm_socket_deadline(sock,timeout):
    if sock is None:return None
    def interrupt():
        try:sock.shutdown(socket.SHUT_RDWR)
        except OSError:pass
    timer=threading.Timer(timeout,interrupt)
    timer.daemon=True
    try:timer.start()
    except RuntimeError as exc:raise OSError('Unable to monitor TubeHaus timeout') from exc
    return timer

def read_bounded_headers(conn,timeout):
    sock=getattr(conn,'sock',None)
    deadline=time.monotonic()+timeout
    timer=arm_socket_deadline(sock,timeout)
    try:
        response=conn.getresponse()
        if time.monotonic()>=deadline:raise TimeoutError('TubeHaus response headers timed out')
        return response,sock
    finally:
        if timer:timer.cancel()

def read_bounded_body(response,limit,timeout,sock=None):
    # A socket timeout alone does not stop a response that trickles bytes forever.
    deadline=time.monotonic()+timeout
    read=getattr(response,'read1',None) or response.read
    chunks=[]
    size=0
    timer=None
    if sock is not None and getattr(response,'chunked',False):
        # HTTPResponse can block inside a slowly delivered chunk-size line.
        timer=arm_socket_deadline(sock,timeout)
    try:
        while True:
            remaining=deadline-time.monotonic()
            if remaining<=0:raise TimeoutError('TubeHaus response timed out')
            # HTTPResponse may close a connection after its last Content-Length byte.
            if sock is not None and sock.fileno()>=0:sock.settimeout(remaining)
            chunk=read(min(65536,limit+1-size))
            if time.monotonic()>=deadline:raise TimeoutError('TubeHaus response timed out')
            if not chunk:return b''.join(chunks)
            chunks.append(chunk)
            size+=len(chunk)
            if size>limit:raise ValueError('TubeHaus response too large')
    finally:
        if timer:timer.cancel()

def read_catalog_body(response,sock=None):
    return read_bounded_body(response,CATALOG_MAX_BYTES,CATALOG_BODY_TIMEOUT,sock)

def fetch_catalog(path):
    conn=http.client.HTTPConnection(*UPSTREAM,timeout=CATALOG_HEADER_TIMEOUT)
    try:
        conn.request('GET',path,headers={'Authorization':auth,'Accept-Encoding':'identity'})
        response,upstream_socket=read_bounded_headers(conn,CATALOG_HEADER_TIMEOUT)
        if response.status!=200:raise OSError('TubeHaus catalog unavailable')
        data=read_catalog_body(response,upstream_socket)
        result=json.loads(data)
        if isinstance(result,dict) and result.get('error'):raise ValueError('Invalid TubeHaus catalog response')
        return result
    finally:conn.close()

class TvTitles:
    """Small optional metadata cache; title lookups never consume playback slots."""
    def __init__(self,now=time.monotonic):
        self.now=now
        self.lock=threading.Lock()
        self.slot=threading.BoundedSemaphore(1)
        self.cache={}

    def get(self,mid):
        with self.lock:
            cached=self.cache.get(mid)
            if cached and cached[0]>self.now():return {'id':mid,'title':cached[1]}
        if not self.slot.acquire(False):raise CatalogBusy()
        try:
            with self.lock:
                cached=self.cache.get(mid)
                if cached and cached[0]>self.now():return {'id':mid,'title':cached[1]}
            path='/api/v1/videos/'+mid+'?'+urlencode({'fast':1,'fields':'videoId,title'})
            data=fetch_catalog(path)
            if not isinstance(data,dict) or data.get('videoId',mid)!=mid:raise ValueError('Invalid title metadata')
            title=catalog_text(data.get('title'))
            if title==mid:title=''
            if title:
                with self.lock:
                    self.cache.pop(mid,None)
                    while len(self.cache)>=128:self.cache.pop(next(iter(self.cache)))
                    self.cache[mid]=(self.now()+600,title)
            return {'id':mid,'title':title}
        finally:self.slot.release()

tv_titles=TvTitles()

def compact_cast_reply(data):
    """Discard only commands superseded by the last valid TIZEN.ER selection."""
    try:reply=json.loads(data)
    except (ValueError,TypeError,RecursionError):return data
    if not isinstance(reply,dict):return data
    seq=reply.get('seq')
    events=reply.get('cmds')
    if (type(seq) not in (int,float) or not 0<=seq<=9007199254740991 or seq!=int(seq)
        or not isinstance(events,list)):return data
    if len(data)<=150000 and len(events)<=128:return data
    def selection(event):
        cmd=event.get('cmd') if isinstance(event,dict) else None
        if not isinstance(cmd,dict):return False
        if cmd.get('type')=='play':
            value=cmd.get('id')
            return isinstance(value,str) and bool(re.fullmatch(r'[A-Za-z0-9_-]{11}',value))
        queue=cmd.get('queue')
        index=cmd.get('index')
        return (cmd.get('type')=='music' and isinstance(queue,list) and 0<len(queue)<=500
                and type(index) in (int,float) and 0<=index<len(queue) and index==int(index)
                and all(isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9_-]{11}',value) for value in queue))
    last=next((i for i in range(len(events)-1,-1,-1) if selection(events[i])),-1)
    if last<=0 or len(events)-last>128:return data
    shortened=dict(reply,cmds=events[last:])
    try:result=json.dumps(shortened,separators=(',',':')).encode()
    except (ValueError,TypeError,RecursionError):return data
    return result if len(result)<=150000 else data

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        self.send_header('Access-Control-Allow-Origin','*')
        super().end_headers()
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Headers','Range, Content-Type')
        self.send_header('Access-Control-Allow-Methods','GET, HEAD, POST, OPTIONS')
        self.end_headers()
    def do_POST(self):self.do_GET()
    def do_HEAD(self):self.do_GET()
    def do_GET(self):
        try:self.handle_request()
        except (BrokenPipeError,ConnectionResetError):pass
        except (OSError,http.client.HTTPException,ValueError,TypeError,KeyError):
            if not getattr(self,'started',False):self.send_error(502)
    def send_json(self,value):
        data=json.dumps(value).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.started=True
        self.wfile.write(data)
    def handle_request(self):
        local=self.server is loopback
        if self.client_address[0]!=('127.0.0.1' if local else TV):return self.send_error(403)
        secret=internal if local else prefix
        if not self.path.startswith(secret) or len(self.path)>2048:return self.send_error(403)
        path=self.path[len(secret)-1:]
        u=urlsplit(path)
        if u.netloc or u.scheme or '#' in path:return self.send_error(400)
        if self.command=='POST':
            if local or path!='/cast/state':return self.send_error(404)
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=4096:return self.send_error(400)
            self.connection.settimeout(8)
            state=json.loads(self.rfile.read(length))
            if not isinstance(state,dict) or set(state)-{'v','title','pos','len','playing','ended'}:
                return self.send_error(400)
            state['id']=SCREEN
            return self.forward('/api/p/yt/cast/state',False,json.dumps(state).encode())
        if not local and self.command=='GET' and u.path=='/tv/title':
            try:
                args=parse_qs(u.query,keep_blank_values=True,max_num_fields=1)
                if set(args)!={'id'} or len(args['id'])!=1 or not re.fullmatch(r'[A-Za-z0-9_-]{11}',args['id'][0]):
                    return self.send_error(400)
            except ValueError:return self.send_error(400)
            try:return self.send_json(tv_titles.get(args['id'][0]))
            except CatalogBusy:return self.send_error(503)
        if not local and self.command=='GET' and u.path in ('/tv/catalog','/tv/queue','/tv/queue/resume'):
            try:
                resume=u.path=='/tv/queue/resume'
                params=parse_qs(u.query,keep_blank_values=True,max_num_fields=3 if resume or u.path=='/tv/catalog' else 2)
                if any(len(values)!=1 for values in params.values()):raise ValueError()
                args={key:values[0] for key,values in params.items()}
                expected=({'view','position','order'} if resume else
                          {'view','start'} if u.path=='/tv/catalog' else {'view','file'})
                if u.path=='/tv/queue' and set(args)=={'token','position'}:
                    if not re.fullmatch(r'[A-Za-z0-9_-]{24}',args['token']) or not re.fullmatch(r'[0-9]{1,5}',args['position']):
                        raise ValueError()
                    status,result=tv_queue_continue(args['token'],int(args['position']))
                    return self.send_json(result) if result is not None else self.send_error(status)
                focused=(u.path=='/tv/catalog' and set(args)==(expected|{'focus'}) and 0<len(args['focus'])<=2048)
                if (set(args)!=expected and not focused) or ('start' in args and not re.fullmatch(r'[0-9]{1,5}',args['start'])):
                    raise ValueError()
                if resume and (not re.fullmatch(r'[0-9]{1,5}',args['position']) or
                               not re.fullmatch(r'[0-9a-f]{64}',args['order'])):
                    raise ValueError()
            except ValueError:return self.send_error(400)
            try:
                if resume:result=tv_queue_resume(args['view'],int(args['position']),args['order'],fetch_catalog)
                elif u.path=='/tv/catalog':result=tv_catalog_page(args['view'],int(args['start']),fetch_catalog,args.get('focus',''))
                else:result=tv_queue_open(args['view'],args['file'],fetch_catalog)
            except CatalogRequestError:return self.send_error(400)
            except CatalogBusy:return self.send_error(503)
            return self.send_json(result) if result is not None else self.send_error(409)
        if not local and self.command=='GET' and path=='/check':
            return self.send_json({'tubeBridge':1,'upstream':check_tubehaus()})
        poll=re.fullmatch(r'/cast/wait[?]since=(-1|[0-9]{1,16})(&music=1)?(&compact=1)?',path)
        if poll and not local and self.command=='GET':
            return self.forward('/api/p/yt/cast/wait?id='+SCREEN+
                '&name=%5B%20ZMRD.TV%20%5D%20%3A%3A%20SAMSUNG&tv=1&remote=1&since='+poll[1]+(poll[2] or ''),
                False,compact_cast=bool(poll[3]))
        m=re.fullmatch(r'/media/([\w-]{24})(/audio\.ts)?',u.path)
        if m:
            entry=lookup_entry(m[1])
            if not entry:return self.send_error(410)
            target,_,fmt=entry
            mime=fmt.get('type','')
            progressive_audio=m[2] and re.match(r'^video/mp4\b',mime,re.I) and re.search(r'mp4a\.40\.2(?:[,\s";]|$)',mime,re.I)
            if not local and (mime.startswith('audio/') or progressive_audio):
                start=int(parse_qs(u.query).get('start',['0'])[0])
                if not 0<=start<604800:return self.send_error(400)
                if progressive_audio:return self.mux((m[1],),start,trim=True)
                return self.mux((m[1],),start)
            if m[2]:return self.send_error(404)
            return self.forward(target,True)
        if local:return self.send_error(404)
        j=re.fullmatch(r'/join/([\w-]{24})/([\w-]{24})/stream\.(?:mp4|ts)',u.path)
        if j:
            if not all(lookup(t) for t in j.groups()):return self.send_error(410)
            start=int(parse_qs(u.query).get('start',['0'])[0])
            if not 0<=start<604800:return self.send_error(400)
            return self.mux(j.groups(),start)
        if not re.fullmatch(r'/api/(?:p/yt/(?:mstate|lib|pl|topic|feed|music/(?:mix|artist|album|search))|v1/(?:videos/[\w-]{11}|playlists/[\w-]+|trending|search))',u.path):return self.send_error(404)
        if set(parse_qs(u.query)) - set('id key hl region list v type q local fast'.split()):return self.send_error(400)
        self.forward(path,False)
    def forward(self,path,media,body=None,compact_cast=False):
        conn=http.client.HTTPConnection(*UPSTREAM,timeout=RESPONSE_HEADER_TIMEOUT)
        headers={'Authorization':auth,'Accept-Encoding':'identity'}
        ran=self.headers.get('Range','').strip()
        if media and re.fullmatch(r'bytes=(?:[0-9]+-[0-9]*|-[0-9]+)',ran,re.I):
            headers['Range']='bytes='+ran[6:]
        try:
            method='POST' if body is not None else 'GET'
            # Prefer upstream HEAD for direct media metadata. Keep the existing
            # GET header probe for ranges and providers that reject HEAD.
            if media and self.command=='HEAD' and 'Range' not in headers:method='HEAD'
            if body is not None:headers['Content-Type']='application/json'
            conn.request(method,path,body=body,headers=headers)
            r,upstream_socket=read_bounded_headers(conn,RESPONSE_HEADER_TIMEOUT)
            if method=='HEAD' and r.status in (405,501):
                conn.close()
                conn.request('GET',path,headers=headers)
                r,upstream_socket=read_bounded_headers(conn,RESPONSE_HEADER_TIMEOUT)
            if media and r.status==416:
                self.send_response(416)
                size=r.getheader('Content-Range')
                if size:self.send_header('Content-Range',size)
                self.send_header('Content-Length','0')
                self.end_headers()
                self.started=True
                return
            if r.status not in (200,206):return self.send_error(r.status if 400<=r.status<600 else 502)
            if media:
                self.send_response(r.status)
                for k in ['Content-Type','Content-Length','Content-Range','Accept-Ranges']:
                    if r.getheader(k):self.send_header(k,r.getheader(k))
                self.end_headers()
                self.started=True
                if self.command!='HEAD':copy_available(r,self.wfile)
                return
            try:data=read_bounded_body(r,RESPONSE_MAX_BYTES,RESPONSE_BODY_TIMEOUT,upstream_socket)
            except ValueError:return self.send_error(502)
            if compact_cast:data=compact_cast_reply(data)
            if path.startswith('/api/v1/videos/'):
                d=json.loads(data)
                if not isinstance(d,dict):raise ValueError('Invalid video metadata')
                out={'lengthSeconds':d.get('lengthSeconds'),'audioFromVideo':True,'title':str(d.get('title') or '')[:200],
                     'author':str(d.get('author') or '')[:200]}
                for field in ('adaptiveFormats','formatStreams'):
                    out[field]=[]
                    formats=d.get(field)
                    if not isinstance(formats,list):continue
                    for f in formats:
                        if not isinstance(f,dict):continue
                        mime=f.get('type');original=f.get('url')
                        if not isinstance(mime,str) or not isinstance(original,str) or not re.search('avc1|mp4a',mime,re.I):continue
                        if field=='adaptiveFormats' and str(f.get('itag')) not in ('140','136','135','134','133','160'):
                            if not re.match(r'^audio/mp4\b',mime,re.I) or not re.search(r'mp4a\.40\.2(?:[,\s";]|$)',mime,re.I):continue
                        url=remember(original,f)
                        if url:out[field].append(dict(f,url=url))
                data=json.dumps(out).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            if self.command!='HEAD':self.wfile.write(data)
        finally:conn.close()
    def mux(self,names,start,trim=False):
        if self.command=='HEAD':return mux_headers(self)
        if not slots.acquire(False):return self.send_error(503)
        try:
            cmd=['ffmpeg','-nostdin','-v','error']
            for name in names:
                if not start:cmd+=['-seekable','0']
                if start:cmd+=['-ss',str(start)]
                cmd+=['-probesize','32768','-analyzeduration','100000','-i','http://127.0.0.1:'+str(loopback.server_port)+internal+'media/'+name]
            # Input seeking can land on an earlier video keyframe. Discard its
            # audio preroll after seeking so resume starts at the requested time.
            if trim and start:cmd+=['-ss','0']
            audio=len(names)==1
            cmd+=['-map','0:a:0'] if audio else ['-map','0:v:0','-map','1:a:0']
            cmd+=['-c','copy']
            if not audio:cmd+=['-bsf:v','h264_mp4toannexb,dump_extra=freq=keyframe']
            cmd+=['-f','mpegts','pipe:1']
            with subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as p:
                try:
                    # Report success only after ffmpeg has started producing the stream.
                    try:first=first_mux_bytes(p.stdout)
                    except TimeoutError:return self.send_error(504)
                    if not first:return self.send_error(502)
                    mux_headers(self)
                    self.wfile.write(first)
                    copy_available(p.stdout,self.wfile,MUX_IDLE_TIMEOUT)
                finally:
                    if p.poll() is None:p.kill()
        finally:slots.release()

if __name__=='__main__':
    arg=argparse.ArgumentParser(description=__doc__)
    arg.add_argument('--tv',default=os.environ.get('TV_IP'),help='IPv4 televizoru')
    a=arg.parse_args()
    TV=str(ipaddress.IPv4Address(a.tv))
    if not ipaddress.ip_address(TV).is_private:arg.error('Použij LAN adresu TV.')
    if not shutil.which('ffmpeg'):arg.error('Nainstaluj ffmpeg.')
    cfg=json.loads(Path('/run/zmrd-tv.json').read_text())
    account_user=cfg['account'][0]
    auth='Basic '+base64.b64encode(':'.join(cfg['account']).encode()).decode()
    prefix='/'+cfg['key']+'/'
    loopback=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=loopback.serve_forever,daemon=True).start()
    server=ThreadingHTTPServer((BIND,58081),Handler)
    print('ZMRD-HAUS LAN ·',BIND,'port 58081 · TV',TV,flush=True)
    server.serve_forever()
