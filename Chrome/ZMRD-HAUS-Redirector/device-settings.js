'use strict';

const deviceMode = document.getElementById('device-mode');
const deviceAddress = document.getElementById('device-address');
const deviceUser = document.getElementById('device-user');
const devicePassword = document.getElementById('device-password');
const deviceStatus = document.getElementById('device-status');
const deviceSave = document.getElementById('device-save');
const deviceClear = document.getElementById('device-clear');
const deviceForm = document.getElementById('device-fields');

deviceMode.addEventListener('change', () => { deviceForm.hidden = deviceMode.value === 'browser'; });
send({type:'state'}).then(state => {
    deviceMode.value = state.device.mode;
    deviceAddress.value = state.device.endpoint;
    deviceForm.hidden = deviceMode.value === 'browser';
    deviceSave.disabled = false;
}).catch(error => { deviceStatus.textContent = error.message; });

deviceSave.addEventListener('click', async () => {
    deviceSave.disabled = true;
    try {
        const mode = deviceMode.value;
        const endpoint = mode === 'browser' ? '' : deviceEndpoint(deviceAddress.value).endpoint;
        if (endpoint && !await chrome.permissions.request({origins:[deviceEndpoint(endpoint).permission]})) {
            throw Error('Přístup k zařízení nebyl povolen.');
        }
        await show(await send({type:'deviceSettings',mode,endpoint,user:deviceUser.value,
            password:devicePassword.value,clearCredentials:deviceClear.checked}));
        devicePassword.value = '';
        deviceUser.value = '';
        deviceClear.checked = false;
        deviceStatus.textContent = 'Cíl uložen.';
    } catch (error) {
        deviceStatus.textContent = error.message;
    } finally {
        deviceSave.disabled = false;
    }
});
