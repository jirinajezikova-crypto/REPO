var USER_MAIL="kihoma5525@nspremium.com",USER_PASS="PLAYER123!";
"use strict";
var signedIn = false, checking = false;
function clockNow() { var t = new Date(); document.getElementById('clock').textContent = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2); }
clockNow();
setInterval(clockNow, 30000);
var ptLogin=(function(){
    var label=document.getElementById('account'),dialog=document.getElementById('authBox'),mail=document.getElementById('authMail'),pass=document.getElementById('authPass'),status=document.getElementById('authStatus'),buttons=dialog.querySelectorAll('button'),controls=dialog.querySelectorAll('input,button');
    var seq=0,request=null,timeout=0,autotimer=0,previous=null,opened=false,mode='preset',note='',focusAt=0;
    function read(k){try{return localStorage.getItem(k)||'';}catch(e){return '';}}
    function put(k,v){try{if(v)localStorage.setItem(k,v);else localStorage.removeItem(k);}catch(e){}}
    function update(s){note=s;label.textContent='Přehraj.to   ·   '+s;label.style.color=signedIn?'#ff9b43':'#c3d1dd';status.textContent=s;}
    function stop(){
        ++seq;clearTimeout(timeout);clearTimeout(autotimer);checking=false;
        var x=request;request=null;
        if(x)try{x.abort();}catch(e){}
    }
    function run(user,password,kind){
        stop();signedIn=false;checking=true;update('Ověřuji účet…');
        var id=seq;
        function end(ok,text){
            if(id!==seq)return;
            stop();signedIn=ok;
            if(ok){put('ptFail','');put('ptRejected','');put('ptMail',user);}
            else put('ptFail',String(Date.now()));
            update(text);
        }
        function declined(){put('ptRejected','1');end(false,'Host · ověř přihlašovací údaje v Účtu');}
        function fail(){end(false,'Host · HTTPS nebo síť nedostupná');}
        timeout=setTimeout(function(){end(false,'Host · vypršel čas přihlášení');},24000);
        function call(path,body,cb){
            var x;
            try{
                x=request=new XMLHttpRequest();
                x.open(body?'POST':'GET','https://prehrajto.cz/'+path,true);
                x.withCredentials=true;
                try{x.timeout=12000;}catch(e){}
                if(body)x.setRequestHeader('Content-Type','application/x-www-form-urlencoded; charset=UTF-8');
                x.onerror=x.ontimeout=x.onabort=function(){if(id===seq&&request===x)fail();};
                x.onload=function(){
                    if(id!==seq||request!==x)return;
                    request=null;
                    try{
                        if(!x.status)return fail();
                        if(x.status!==200)return end(false,'Host · HTTP '+x.status);
                        cb(x.responseText||'',x.responseURL||'');
                    }catch(e){end(false,'Host · odpověď nelze přečíst');}
                };
                x.send(body||null);
            }catch(e){fail();}
        }
        function active(s){return /(?:[?&]do=(?:[^"'&]*-)?(?:logout|signout)|\/odhlasit|>\s*Odhlásit|data-dialog-open=["']logout)/i.test(s);}
        function confirmed(){end(true,'Přihlášeno');}
        function attr(tag,n){var a=new RegExp('\\s'+n+'\\s*=\\s*(["\x27])(.*?)\\1','i').exec(tag);return a?decodeEntities(a[2]):'';}
        call('','',function(home){
            if(active(home)){
                if(user&&read('ptMail')&&user.toLowerCase()!==read('ptMail').toLowerCase()&&home.toLowerCase().indexOf(user.toLowerCase())<0)
                    return end(false,'Jiná relace · nejprve ukonči přihlášení na webu');
                return confirmed();
            }
            if(!password)return end(false,'Host · zadej heslo v Účtu');
            var forms=home.match(/<form\b[^>]*>[\s\S]*?<\/form>/gi)||[],form='',path='';
            forms.forEach(function(s){
                var tag=s.slice(0,s.indexOf('>')+1),action=attr(tag,'action').replace(/^https:\/\/prehrajto\.cz/,'');
                if(/^\/?\?frm=loginDialog-login-loginForm$/.test(action)&&/name=["']password["']/i.test(s)){form=s;path=action.replace(/^\//,'');}
            });
            if(!form)return end(false,'Host · formulář nenalezen');
            var fields=['email='+encodeURIComponent(user),'password='+encodeURIComponent(password),'remember_login=on','login='+encodeURIComponent('Přihlásit se')];
            (form.match(/<input\b[^>]*>/gi)||[]).forEach(function(tag){
                var n=attr(tag,'name');
                if(attr(tag,'type')==='hidden'&&n&&!/^(email|password|login|remember_login)$/i.test(n))fields.push(encodeURIComponent(n)+'='+encodeURIComponent(attr(tag,'value')));
            });
            call(path,fields.join('&'),function(result){
                if(active(result))return confirmed();
                var fragment=result;
                if(/^\s*\{/.test(result))try{fragment=JSON.stringify(JSON.parse(result).snippets||{});}catch(e){}
                var f=/<form\b[^>]*loginDialog-login-loginForm[^>]*>[\s\S]*?<\/form>/i.exec(fragment);
                if(f&&/(?:class=["'][^"']*(?:invalid|error)|neplatn|nespráv|špatn|přihlašovací údaje)/i.test(f[0].replace(/data-nette-rules='[^']*'/gi,'')))return declined();
                call('oblibena-videa/','',function(page,url){
                    if(active(page)||(/^https:\/\/prehrajto\.cz\/oblibena-videa\/?(?:[?#]|$)/.test(url)&&page.length>500&&!/frm-loginDialog-login-loginForm/.test(page)))return confirmed();
                    put('ptRejected','1');end(false,'Host · účet nepotvrzen, ověř údaje a cookies');
                });
            });
        });
    }
    function choose(m){mode=m;put('ptMode',mode);put('ptRejected','');}
    function focus(i){focusAt=Math.max(0,Math.min(controls.length-1,i));controls[focusAt].focus();}
    function open(){
        if(opened)return;clearTimeout(autotimer);
        opened=true;previous=document.activeElement;dialog.style.display='block';
        mail.value=USER_MAIL;pass.value='';status.textContent=note;focus(2);
    }
    function close(){
        opened=false;pass.value='';dialog.style.display='none';
        if(previous&&document.body.contains(previous))previous.focus();
        if(document.activeElement===document.body)document.querySelector('section').children[4].focus();
    }
    buttons[0].onclick=function(){
        var u=mail.value.trim(),p=pass.value;
        if(!u||!p){status.textContent='Vyplň e-mail i heslo.';focus(!u?0:1);return;}
        choose('manual');pass.value='';run(u,p,'manual');
    };
    buttons[1].onclick=function(){choose('preset');mail.value=USER_MAIL;pass.value='';run(USER_MAIL,USER_PASS,'preset');};
    buttons[2].onclick=function(){stop();choose('guest');signedIn=false;pass.value='';update('Host · automatické přihlášení vypnuto');close();};
    buttons[3].onclick=close;
    function key(e){
        if(!opened)return false;
        var k=e.keyCode,f=document.activeElement,i=Array.prototype.indexOf.call(controls,f);
        if(i<0)i=focusAt;
        if(k===27||k===10009||k===461||k===65385)close();
        else if(k===38)focus(i>=2?1:0);
        else if(k===40||k===65376)focus(i<2?i+1:i);
        else if(i<2)return true;
        else if(k===37||k===39)focus(Math.max(2,i+(k===37?-1:1)));
        else if(k===13&&!e.repeat)controls[i].click();
        e.preventDefault();return true;
    }
    function auto(){
        if(mode==='guest')return update('Host · automatické přihlášení vypnuto');
        if(read('ptRejected'))return update('Host · ověř účet přes INFO');
        var ago=Date.now()-Number(read('ptFail'));
        if(ago>=0&&ago<180000)return update('Host · opakovat přes Účet');
        update('Host · účet na pozadí');
        autotimer=setTimeout(function(){if(!opened&&!signedIn&&!checking)run(USER_MAIL,USER_PASS,'preset');},550);
    }
    return {start:auto,open:open,key:key,stop:stop,visible:function(){return opened;}};
}());
