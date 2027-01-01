'use strict';

(() => {
    const marker = 'zmrd-redirector-hidden-tiktok';
    const cardSelector = '.MjjYud, .g, .Gx5Zad, .Ww4FFb';
    const headings = 'h3, [role="heading"][aria-level="3"]';

    function isTikTokLink(anchor) {
        if (!anchor) return false;
        try {
            let url = new URL(anchor.href);
            if (url.origin === location.origin && url.pathname === '/url') {
                url = new URL(url.searchParams.get('url') || url.searchParams.get('q'));
            }
            return /^https?:$/.test(url.protocol) &&
                (url.hostname === 'tiktok.com' || url.hostname.endsWith('.tiktok.com'));
        } catch {
            return false;
        }
    }

    let hidden = new Set();
    function scan() {
        const params = new URLSearchParams(location.search);
        const next = new Set();
        if (location.pathname === '/search' &&
            (params.get('tbm') === 'vid' || params.get('udm') === '7')) {
            const search = document.querySelector('#search');
            for (const heading of search?.querySelectorAll(headings) || []) {
                const anchor = heading.closest('a[href]') || heading.querySelector('a[href]');
                if (!isTikTokLink(anchor)) continue;
                const card = heading.closest(cardSelector);
                // Keep grouped results intact if we cannot isolate one result.
                if (card && search.contains(card) && card.querySelectorAll(headings).length === 1) {
                    next.add(card);
                }
            }
        }
        for (const card of hidden) if (!next.has(card)) card.classList.remove(marker);
        for (const card of next) if (!hidden.has(card)) card.classList.add(marker);
        hidden = next;
    }

    let pending = false;
    function schedule() {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => {
            pending = false;
            scan();
        });
    }

    new MutationObserver(schedule).observe(document.body, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['href']
    });
    window.addEventListener('popstate', schedule);
    schedule();
})();
