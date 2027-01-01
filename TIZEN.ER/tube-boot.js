'use strict';
(function () {
    var back = document.getElementById('tubeBootBack');
    var dest = 'index.html';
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
    try { window.tizen.tvinputdevice.registerKey('0'); } catch (e) {}
    var timer = setTimeout(function () {
        document.getElementById('status').textContent = 'TubeHaus se nepodařilo spustit. [ ZPĚT / 0 ] NÁVRAT';
    }, 2500);
    window.tubeBootReady = function () {
        clearTimeout(timer);
        document.removeEventListener('keydown', key);
        back.style.display = 'none';
    };
}());
