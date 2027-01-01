'use strict';
(function (win, doc) {
    var canvas = doc.getElementById('tvCanvas');
    if (!canvas) return;
    var lastWidth = 0, lastHeight = 0;

    function fit() {
        var root = doc.documentElement;
        var width = win.innerWidth || (root && root.clientWidth);
        var height = win.innerHeight || (root && root.clientHeight);
        if (!(width > 0 && height > 0) || (width === lastWidth && height === lastHeight)) return;
        // The TV keyboard can temporarily resize only the vertical viewport.
        var focused = doc.activeElement;
        if (width === lastWidth && height < lastHeight && focused &&
            /^(INPUT|TEXTAREA)$/i.test(focused.tagName)) return;

        var scale = Math.min(width / 1280, height / 720);
        canvas.style.left = ((width - 1280 * scale) / 2) + 'px';
        canvas.style.top = ((height - 720 * scale) / 2) + 'px';
        canvas.style.webkitTransform = canvas.style.transform = scale === 1 ? 'none' : 'scale(' + scale + ')';
        lastWidth = width;
        lastHeight = height;
    }

    fit();
    if (win.addEventListener) {
        win.addEventListener('resize', fit);
        win.addEventListener('pageshow', fit);
    }
}(window, document));
