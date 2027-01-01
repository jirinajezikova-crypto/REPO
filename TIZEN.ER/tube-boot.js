'use strict';
(function () {
    var back = document.getElementById('tubeBootBack');
    var dest = 'index.html', failedFile = '';
    try {
        var launch = JSON.parse(localStorage.getItem('tubeLaunch') || '{}');
        if (launch && launch.from === 'play') dest = 'play.html';
    } catch (e) {}
    function goBack() { location.replace(dest); }
    function key(e) {
        if ([13, 27, 48, 461, 10009].indexOf(e.keyCode) === -1) return;
        e.preventDefault();
        goBack();
    }
    back.onclick = goBack;
    document.addEventListener('keydown', key);
    function startupError(e) {
        var url = e.filename || (e.target && e.target.src) || '';
        var file = /(?:^|\/)(tube-media|tube|trakt|lan)\.js(?:[?#].*)?$/.exec(url);
        if (file) failedFile = file[1] + '.js' +
            (typeof e.lineno === 'number' && e.lineno > 0 ? ':' + e.lineno : '');
    }
    if (window.addEventListener) window.addEventListener('error', startupError, true);
    var timer = setTimeout(function () {
        document.getElementById('status').textContent = 'TubeHaus se nepodařilo spustit' +
            (failedFile ? ' (' + failedFile + ')' : '') + '. [ ZPĚT / 0 ] NÁVRAT';
        // The rescue path owns this key only if the main screen failed to start.
        try { window.tizen.tvinputdevice.registerKey('0'); } catch (e) {}
    }, 2500);
    window.tubeBootReady = function () {
        clearTimeout(timer);
        if (window.removeEventListener) window.removeEventListener('error', startupError, true);
        document.removeEventListener('keydown', key);
        back.style.display = 'none';
    };
}());
