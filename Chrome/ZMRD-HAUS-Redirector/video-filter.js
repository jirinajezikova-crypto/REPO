'use strict';

(() => {
    if (window.__zmrdTikTokFilter) return;
    const marker = 'zmrd-redirector-hidden-tiktok';
    const cardSelector = '.MjjYud, .g, .Gx5Zad, .Ww4FFb, article, [role="listitem"]';
    const headings = 'h3, [role="heading"][aria-level="3"]';

    function resultUrl(anchor) {
        if (!anchor) return null;
        try {
            let url = new URL(anchor.href);
            if (url.origin === location.origin) {
                if (url.pathname !== '/url') return null;
                url = new URL(url.searchParams.get('url') || url.searchParams.get('q'));
            }
            return /^https?:$/.test(url.protocol) ? url : null;
        } catch {
            return null;
        }
    }

    function isTikTok(url) {
        return url && (url.hostname === 'tiktok.com' || url.hostname.endsWith('.tiktok.com'));
    }

    function isTikTokResult(card, heading) {
        const anchor = heading.closest('a[href]') || heading.querySelector('a[href]');
        const target = resultUrl(anchor);
        if (target && !isTikTok(target)) return false;
        // Cards can also contain links to other sites or keep the title and link separate.
        const links = card.querySelectorAll('a[href]');
        if (links.length > 20) return false;
        const targets = Array.from(links, resultUrl).filter(Boolean);
        return Boolean(target || targets.length) && targets.every(isTikTok);
    }

    function isStandaloneTikTokCard(card) {
        const links = card.querySelectorAll('a[href]');
        if (!links.length || links.length > 20) return false;
        const targets = Array.from(links, resultUrl).filter(Boolean);
        return targets.length > 0 && targets.every(isTikTok);
    }

    let hidden = new Set(), active = true;
    function scan() {
        const params = new URLSearchParams(location.search);
        const next = new Set();
        if (location.pathname === '/search' &&
            (params.get('tbm') === 'vid' || ['7', 'vids'].includes(params.get('udm')))) {
            const search = document.querySelector('#search, #rso, #res') ||
                document.querySelector('main, [role="main"]');
            for (const heading of search?.querySelectorAll(headings) || []) {
                const card = heading.closest(cardSelector);
                // Keep grouped results intact if we cannot isolate one result.
                if (card && search.contains(card) && card.querySelectorAll(headings).length === 1 &&
                    isTikTokResult(card, heading)) {
                    next.add(card);
                }
            }
            // Google also renders video cards with no h3 heading.
            for (const anchor of search?.querySelectorAll('a[href]') || []) {
                if (!isTikTok(resultUrl(anchor))) continue;
                const card = anchor.closest(cardSelector);
                if (card && search.contains(card) && isStandaloneTikTokCard(card)) next.add(card);
            }
        }
        for (const card of hidden) if (!next.has(card)) card.classList.remove(marker);
        for (const card of next) if (!hidden.has(card)) card.classList.add(marker);
        hidden = next;
    }

    let pending = false;
    function schedule() {
        if (!active || pending) return;
        pending = true;
        requestAnimationFrame(() => {
            pending = false;
            if (active) scan();
        });
    }

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['href']
    });
    window.addEventListener('popstate', schedule);
    function stop() {
        active = false;
        observer.disconnect();
        window.removeEventListener('popstate', schedule);
        for (const card of hidden) card.classList.remove(marker);
        hidden.clear();
        delete window.__zmrdTikTokFilter;
        if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage)
            chrome.runtime.onMessage.removeListener(onMessage);
    }
    function onMessage(message, sender, reply) {
        if (message?.type === 'tiktokFilterPing') reply({ok:true});
        else if (message?.type === 'tiktokFilterStop') { stop(); reply({ok:true}); }
    }
    window.__zmrdTikTokFilter = {stop};
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage)
        chrome.runtime.onMessage.addListener(onMessage);
    schedule();
})();
