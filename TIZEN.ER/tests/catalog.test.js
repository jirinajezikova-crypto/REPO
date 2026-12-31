'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function openCatalog() {
    const nodes = new Map(), events = {};
    function element(tag) {
        return {
            tagName: tag, children: [], style: {}, textContent: '',
            appendChild(child) { this.children.push(child); this.lastChild = child; },
            focus() { document.activeElement = this; },
            get innerHTML() { return this.markup || ''; },
            set innerHTML(value) { this.markup = value; this.children = []; this.lastChild = null; },
        };
    }
    nodes.set('section', element('section'));
    for (let i = 0; i < 8; i++) nodes.get('section').appendChild(element(i ? 'button' : 'input'));
    const document = {
        querySelector(id) {
            if (!nodes.has(id)) nodes.set(id, element(id));
            return nodes.get(id);
        },
        createElement: element,
        createTextNode: text => ({nodeType: 3, nodeValue: text}),
        addEventListener(name, fn) { events[name] = fn; },
    };
    const films = Array.from({length: 10}, (_, i) => ({u: '/film/' + i, n: 'Film ' + (i + 1), y: '2025'}));
    const scope = vm.createContext({
        document, window: {libraryData: [films, [], [], []], setTimeout() {}},
        localStorage: {getItem: () => null, setItem() {}}, location: {hash: ''},
        ptLogin: {start() {}, key: () => false},
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    });
    vm.runInContext(fs.readFileSync(require.resolve('../legacy.js'), 'utf8'), scope);
    return {nodes, document, key(code) { events.keydown({keyCode: code, preventDefault() {}}); }};
}

test('PLAY.ER arrow navigation reuses each page and still updates the title details and focus', () => {
    const {nodes, document, key} = openCatalog();
    const nodesBefore = nodes.get('#titles').children.slice();
    const footer = nodes.get('footer').innerHTML;
    const tabs = nodes.get('#types').children.slice();
    key(40);
    assert.equal(document.activeElement, nodesBefore[1]);
    assert.equal(nodes.get('#types').children[0], tabs[0]);
    assert.match(tabs[0].textContent, /2 \/ 10$/);
    assert.equal(nodes.get('#summary').children[1].children[0].textContent, 'Film 2');
    assert.equal(nodes.get('footer').innerHTML, footer);
    nodes.get('#titles').children.forEach((button, index) => assert.equal(button, nodesBefore[index]));
    key(427);
    assert.notEqual(nodes.get('#titles').children[0], nodesBefore[0]);
    assert.equal(document.activeElement, nodes.get('#titles').children[1]);
    assert.match(nodes.get('#types').children[0].textContent, /9 \/ 10$/);
});
