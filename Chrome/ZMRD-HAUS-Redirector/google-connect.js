'use strict';

(() => {
    const defaults = {keepGoogleResults:false, until:0, device:{mode:'browser'}};
    let state = defaults;
    let sendRevision = 0, notice = null, noticeTimer = 0;
    const videoCard = '.MjjYud, .g, .Gx5Zad, .Ww4FFb';
    const read = () => chrome.storage.local.get(defaults).then(value => { state = value; }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        for (const key of Object.keys(defaults)) {
            if (changes[key]) state[key] = changes[key].newValue ?? defaults[key];
        }
    });
    read();

    function clearNotice() {
        clearTimeout(noticeTimer);
        if (notice?.parentNode) notice.parentNode.removeChild(notice);
        notice = null;
    }

    function showNotice(message) {
        clearNotice();
        if (!document.body) return;
        notice = document.createElement('div');
        notice.setAttribute('role','alert');
        notice.textContent = String(message).slice(0,300);
        Object.assign(notice.style, {
            position:'fixed', right:'18px', bottom:'18px', zIndex:'2147483647',
            maxWidth:'360px', padding:'12px 16px', borderRadius:'8px',
            background:'#261a1a', color:'#ffe8dd', border:'1px solid #e5866b',
            boxShadow:'0 3px 16px #0008', font:'13px/1.4 system-ui,sans-serif'
        });
        document.body.appendChild(notice);
        noticeTimer = setTimeout(clearNotice,7000);
    }

    function supported(link) {
        if (!link) return null;
        try {
            const url = googlePreviewLink(link) || searchResultLink(link);
            return deviceMedia(url, state.device.mode) ? url : null;
        } catch {
            return null;
        }
    }

    function thumbnailLink(target) {
        if (!isGoogleVideos(new URL(location.href)) || !target.closest('img,button,[role="button"]')) return null;
        const card = target.closest(videoCard);
        if (!card?.closest('#search')) return null;
        const links = card.querySelectorAll('a[href]');
        if (links.length > 20) return null;
        const media = new Map();
        for (const anchor of links) {
            const url = supported(anchor.href);
            if (url) media.set(deviceMedia(url,state.device.mode).item.file,url);
        }
        return media.size === 1 ? media.values().next().value : null;
    }

    window.addEventListener('click', event => {
        if (!state.keepGoogleResults || state.until === -1 || state.until > Date.now() ||
            !['kodi','tv'].includes(state.device.mode) || !event.isTrusted || event.defaultPrevented ||
            event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
            !event.target?.closest || !isGoogleResults(new URL(location.href))) return;
        const anchor = event.target.closest('a[href]');
        const direct = supported(anchor?.href);
        const url = direct || thumbnailLink(event.target);
        if (!url) return;
        const page = location.href;
        const revision = ++sendRevision;
        clearNotice();
        event.preventDefault();
        event.stopImmediatePropagation();
        function continueNormally() {
            if (location.href !== page) return;
            if (direct) location.assign(anchor.href);
            else event.target.click();
        }
        chrome.runtime.sendMessage({type:'googleLink',url}).then(reply => {
            if (revision !== sendRevision || location.href !== page) return;
            if (reply?.notice || reply?.error) return showNotice(reply.notice || reply.error);
            if (!reply?.handled && !reply?.error) continueNormally();
        }, () => {
            if (revision === sendRevision && location.href === page)
                showNotice('Odeslání se nepodařilo potvrdit. Zkontroluj Kodi nebo TV.');
        });
    }, true);
})();
