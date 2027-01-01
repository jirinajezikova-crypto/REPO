'use strict';

const deviceMode = document.getElementById('device-mode');
const deviceAddress = document.getElementById('device-address');
const deviceUser = document.getElementById('device-user');
const devicePassword = document.getElementById('device-password');
const deviceStatus = document.getElementById('device-status');
const deviceSave = document.getElementById('device-save');
const deviceTest = document.getElementById('device-test');
const deviceClear = document.getElementById('device-clear');
const deviceForm = document.getElementById('device-fields');

let savedProfiles = {};
function loadDeviceFields() {
    deviceForm.hidden = deviceMode.value === 'browser';
    deviceAddress.value = savedProfiles[deviceMode.value] || '';
    deviceUser.value = '';
    devicePassword.value = '';
    deviceClear.checked = false;
}
deviceMode.addEventListener('change', loadDeviceFields);
send({type:'state'}).then(state => {
    deviceMode.value = state.device.mode;
    savedProfiles = state.deviceProfiles;
    loadDeviceFields();
    deviceSave.disabled = false;
    deviceTest.disabled = false;
}).catch(error => { deviceStatus.textContent = error.message; });

async function useDevice(type) {
    deviceSave.disabled = deviceTest.disabled = deviceMode.disabled = true;
    try {
        const mode = deviceMode.value;
        const device = mode === 'browser' ? null : deviceEndpoint(deviceAddress.value);
        if (device && !await chrome.permissions.request({origins:[device.permission]})) {
            throw Error('Přístup k zařízení nebyl povolen.');
        }
        const endpoint = device?.endpoint || '';
        const state = await send({type,mode,endpoint,user:deviceUser.value,
            password:devicePassword.value,clearCredentials:deviceClear.checked});
        if (type === 'deviceProbe') {
            deviceStatus.textContent = mode !== 'tv' ? 'Kodi odpovídá. Nastavení ulož tlačítkem Uložit cíl.'
                : state.tvConnected === true ? 'TIZEN-EPG odpovídá a aplikace TV se hlásí.'
                : state.tvConnected === false ? 'TIZEN-EPG odpovídá, ale aplikace TV se nehlásí. Otevři TIZEN.ER v televizi.'
                : 'Adresa odpovídá na JSON-RPC, stav TV se nepodařilo zjistit.';
            return;
        }
        await show(state);
        if (endpoint) savedProfiles[mode] = endpoint;
        loadDeviceFields();
        deviceStatus.textContent = 'Cíl uložen.';
    } catch (error) {
        deviceStatus.textContent = error.message;
    } finally {
        deviceSave.disabled = deviceTest.disabled = deviceMode.disabled = false;
    }
}

deviceSave.addEventListener('click', () => useDevice('deviceSettings'));
deviceTest.addEventListener('click', () => useDevice('deviceProbe'));
