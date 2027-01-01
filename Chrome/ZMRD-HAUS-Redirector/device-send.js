'use strict';
const result = document.getElementById('device-result');
const notice = new URLSearchParams(location.search).get('notice');
if (notice) result.textContent = notice;
else chrome.runtime.sendMessage({type:'deviceDispatch',ticket:location.hash.slice(1)}).then(reply => {
    result.textContent = reply?.message || reply?.error || 'Příkaz nelze odeslat.';
    if (reply?.fallbackLink) {
        const link = document.getElementById('open-browser');
        link.href = reply.fallbackLink;
        link.hidden = false;
    }
}).catch(error => { result.textContent = error.message; });
