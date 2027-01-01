import base64,http.client,json,socket,sys
from bridge import UPSTREAM
try:
    with socket.create_connection(('127.0.0.1',58081),timeout=4):pass
    with open('/run/zmrd-tv.json') as f:
        a=json.load(f)['account']
    h='Basic '+base64.b64encode(':'.join(a).encode()).decode()
    c=http.client.HTTPConnection(*UPSTREAM,timeout=12)
    c.request('GET','/api/p/auth/me',headers={'Authorization':h})
    r=c.getresponse()
    if r.status!=200:sys.exit('TubeHaus vrátil HTTP '+str(r.status)+'. Ověř port, přesměrování a účet.')
    if json.loads(r.read()).get('user')!=a[0]:sys.exit('TubeHaus nepotvrdil účet z konfigurace.')
    c.close()
    c=http.client.HTTPConnection(*UPSTREAM,timeout=12)
    c.request('GET','/api/p/yt/mstate',headers={'Authorization':h})
    r=c.getresponse()
    if r.status!=200 or 'recent' not in json.loads(r.read()):sys.exit('TubeHaus nevrátil hudební profil.')
    print('Most naslouchá. TubeHaus potvrdil přihlášení i přístup k hudebnímu profilu.')
except Exception as e:
    sys.exit('Kontrola selhala ('+type(e).__name__+'). Ověř log kontejneru a přístup k zmrd-haus:3010.')
