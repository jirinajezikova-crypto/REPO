'use strict';

const deviceMode = document.getElementById('device-mode');
const deviceAddress = document.getElementById('device-address');
const deviceUser = document.getElementById('device-user');
const devicePassword = document.getElementById('device-password');
const deviceStatus = document.getElementById('device-status');
const sendStatus = document.getElementById('send-status');
const deviceSave = document.getElementById('device-save');
const deviceTest = document.getElementById('device-test');
const deviceClear = document.getElementById('device-clear');

let savedProfiles = {};
let sending = false;
const sendButtons = {kodi: document.getElementById('send-kodi'), tv: document.getElementById('send-tv')};
chrome.storage.session.get({googleSendError:''}).then(({googleSendError}) => {
    if (googleSendError && !sendStatus.textContent) sendStatus.textContent = googleSendError;
}).catch(() => {});

function updateSendButtons() {
    for (const [mode, button] of Object.entries(sendButtons)) {
        button.disabled = sending || !savedProfiles[mode];
    }
}

for (const [mode, button] of Object.entries(sendButtons)) {
    button.addEventListener('click', async () => {
        sending = true;
        updateSendButtons();
        try {
            const [current] = await chrome.tabs.query({active:true,currentWindow:true});
            if (!current?.url) throw Error('Otevři podporované video nebo skladbu.');
            let time;
            try { time = (await chrome.tabs.sendMessage(current.id,{type:'time'}))?.time; } catch {}
            const reply = await redirectorPopup.send({type:'deviceSendNow',mode,url:current.url,time,tabId:current.id});
            sendStatus.textContent = reply.message;
            if (mode === 'kodi') document.dispatchEvent(new Event('redirector-kodi-sent'));
        } catch (error) {
            sendStatus.textContent = error.message;
        } finally {
            sending = false;
            updateSendButtons();
        }
    });
}

function loadDeviceFields() {
    const tv = deviceMode.value === 'tv';
    deviceAddress.placeholder = tv ? 'http://192.168.1.10:58082' : 'http://192.168.1.10:8080';
    document.getElementById('device-hint').textContent = tv
        ? 'Použij adresu TIZEN-EPG. Přihlášení platí do ukončení Chrome.'
        : 'Zapni webový server Kodi a doplněk TUBE.ER. Přihlášení platí do ukončení Chrome.';
    deviceAddress.value = savedProfiles[deviceMode.value] || '';
    deviceUser.value = '';
    devicePassword.value = '';
    deviceClear.checked = false;
}
deviceMode.addEventListener('change', loadDeviceFields);
redirectorPopup.send({type:'state'}).then(state => {
    deviceMode.value = state.device.mode === 'tv' ? 'tv' : 'kodi';
    savedProfiles = state.deviceProfiles;
    loadDeviceFields();
    updateSendButtons();
    deviceSave.disabled = false;
    deviceTest.disabled = false;
}).catch(error => { deviceStatus.textContent = error.message; });

async function useDevice(type) {
    deviceSave.disabled = deviceTest.disabled = deviceMode.disabled = true;
    try {
        const mode = deviceMode.value;
        const device = deviceEndpoint(deviceAddress.value);
        if (device && !await chrome.permissions.request({origins:[device.permission]})) {
            throw Error('Přístup k zařízení nebyl povolen.');
        }
        const endpoint = device?.endpoint || '';
        const state = await redirectorPopup.send({type,mode,endpoint,profileOnly:true,user:deviceUser.value,
            password:devicePassword.value,clearCredentials:deviceClear.checked});
        if (type === 'deviceProbe') {
            deviceStatus.textContent = mode !== 'tv' ? 'Kodi odpovídá a TUBE.ER je povolený.'
                : state.tvConnected === true ? 'TIZEN-EPG odpovídá a aplikace TV se hlásí.'
                : state.tvConnected === false ? 'TIZEN-EPG odpovídá, ale aplikace TV se nehlásí. Otevři TIZEN.ER v televizi.'
                : 'Adresa odpovídá na JSON-RPC, stav TV se nepodařilo zjistit.';
            return;
        }
        await redirectorPopup.show(state);
        if (endpoint) savedProfiles[mode] = endpoint;
        updateSendButtons();
        loadDeviceFields();
        deviceStatus.textContent = 'Zařízení uloženo. Nahoře ho můžeš vybrat jako automatický cíl.';
    } catch (error) {
        deviceStatus.textContent = error.message;
    } finally {
        deviceSave.disabled = deviceTest.disabled = deviceMode.disabled = false;
    }
}

deviceSave.addEventListener('click', () => useDevice('deviceSettings'));
deviceTest.addEventListener('click', () => useDevice('deviceProbe'));
