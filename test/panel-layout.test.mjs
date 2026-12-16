import {test} from 'node:test';
import assert from 'node:assert/strict';
import {panelBounds, panelPreferences} from '../src/panel-layout.mjs';

test('invalid or missing preferences use a bounded right sidebar', () => {
  const defaults = panelPreferences();
  assert.deepEqual(panelPreferences({mode:'other', width:NaN, x:null, y:'1'}), defaults);
  assert.deepEqual(panelBounds(defaults, 1440, 900), {
    mode:'right', dockable:true, width:380, height:900, maxWidth:620, x:1060, y:0,
  });
  assert.equal(panelPreferences({width:-100}).width, 320);
  assert.equal(panelPreferences({width:1000}).width, 620);
});

test('both sides reserve space for Studio without overwriting preferences on resize', () => {
  for (const mode of ['left', 'right']) {
    const preferences = Object.freeze(panelPreferences({mode, width:500}));
    const compact = panelBounds(preferences, 1080, 720);
    assert.equal(compact.width, 320);
    assert.equal(compact.x, mode === 'left' ? 0 : 760);
    assert.equal(panelBounds(preferences, 1079, 720).mode, 'float');
    const restored = panelBounds(preferences, 1440, 720);
    assert.equal(restored.mode, mode);
    assert.equal(restored.width, 500);
  }
});

test('floating panel stays reachable at each edge and on short, narrow screens', () => {
  for (const x of [-500, 5000]) for (const y of [-500, 5000]) {
    const preferences = panelPreferences({mode:'float', x, y});
    for (const [width, height] of [[1440, 900], [1024, 480], [320, 440]]) {
      const box = panelBounds(preferences, width, height);
      assert.equal(box.mode, 'float');
      assert.equal(box.x, x < 0 ? 8 : width - box.width - 8);
      assert.equal(box.y, y < 0 ? 8 : height - box.height - 8);
    }
  }
});
