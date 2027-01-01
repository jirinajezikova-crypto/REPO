'use strict';
// A private widget may fill this at packaging time; public builds contain no credentials.
(function () {
    var bundled = null;
    if (!bundled || !bundled.id) return;
    var address = bundled.address || (typeof LAN_EPG_BASE === 'string' ?
        LAN_EPG_BASE.replace(/:\d+\/?$/, '').replace(/\/+$/, '') + ':58081' : '');
    if (!tubeMedia.bridgeBase(address, bundled.code)) return;
    try {
        if (localStorage.getItem('tubeBridgeBundle') === bundled.id) {
            var saved = null;
            try { saved = JSON.parse(localStorage.getItem('tubeBridge') || 'null'); } catch (e) {}
            if (saved && tubeMedia.bridgeBase(saved.address, saved.code)) return;
        }
        localStorage.setItem('tubeBridge', JSON.stringify({address: address, code: bundled.code}));
        localStorage.setItem('tubeBridgeBundle', bundled.id);
    } catch (e) {}
}());
