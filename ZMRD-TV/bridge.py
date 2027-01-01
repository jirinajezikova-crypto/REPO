#!/usr/bin/env python3
"""Soukromý most pro TV. Nastav TV_IP. Jen pro důvěryhodnou LAN."""
import os, argparse, base64, http.client, ipaddress, json, re, secrets, selectors, shutil, subprocess, threading, time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs

BIND='0.0.0.0'
UPSTREAM=('zmrd-haus',3010)
# One paired TV per bridge. Never accept device identity or sharing flags from the client.
SCREEN='zmrdSamsungJ6200'
paths={}
internal='/'+secrets.token_urlsafe(27)+'/'
lock=threading.Lock()
slots=threading.BoundedSemaphore(2)
MUX_START_TIMEOUT=12
MUX_IDLE_TIMEOUT=45
def remember(url,fmt=None):
    if not re.fullmatch(r'/(?:companion/(?:videoplayback|sabr)|videoplayback)\?[^\s#]+',url):return ''
    name=secrets.token_urlsafe(18)
    with lock:
        while len(paths)>=4096:paths.pop(next(iter(paths)))
        paths[name]=(url,time.monotonic()+3600,fmt or {})
    return '/media/'+name
def lookup(name):
    pair=paths.get(name)
    return pair[0] if pair and pair[1]>time.monotonic() else None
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
    conn=http.client.HTTPConnection(*UPSTREAM,timeout=4)
    try:
        conn.request('GET','/api/p/auth/me',headers={'Authorization':auth,'Accept-Encoding':'identity'})
        response=conn.getresponse()
        if response.status in (401,403):return 'account'
        if response.status!=200:return 'unavailable'
        data=json.loads(response.read(16385))
        if isinstance(data,dict) and isinstance(data.get('user'),str) and data['user'].strip():
            return 'ready'
        return 'account'
    except (OSError,http.client.HTTPException,ValueError):
        return 'unavailable'
    finally:conn.close()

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
        if not local and self.command=='GET' and path=='/check':
            data=json.dumps({'tubeBridge':1,'upstream':check_tubehaus()}).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.started=True
            self.wfile.write(data)
            return
        poll=re.fullmatch(r'/cast/wait[?]since=(-1|[0-9]{1,16})(&music=1)?',path)
        if poll and not local and self.command=='GET':
            return self.forward('/api/p/yt/cast/wait?id='+SCREEN+
                '&name=%5B%20ZMRD.TV%20%5D%20%3A%3A%20SAMSUNG&tv=1&remote=1&since='+poll[1]+(poll[2] or ''),False)
        m=re.fullmatch(r'/media/([\w-]{24})(/audio\.ts)?',u.path)
        if m:
            target=lookup(m[1])
            if not target:return self.send_error(410)
            mime=paths[m[1]][2].get('type','')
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
    def forward(self,path,media,body=None):
        conn=http.client.HTTPConnection(*UPSTREAM,timeout=45)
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
            r=conn.getresponse()
            if method=='HEAD' and r.status in (405,501):
                conn.close()
                conn.request('GET',path,headers=headers)
                r=conn.getresponse()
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
            data=r.read(12000001)
            if len(data)>12000000:return self.send_error(502)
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
    auth='Basic '+base64.b64encode(':'.join(cfg['account']).encode()).decode()
    prefix='/'+cfg['key']+'/'
    loopback=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=loopback.serve_forever,daemon=True).start()
    server=ThreadingHTTPServer((BIND,58081),Handler)
    print('ZMRD-HAUS LAN ·',BIND,'port 58081 · TV',TV,flush=True)
    server.serve_forever()
