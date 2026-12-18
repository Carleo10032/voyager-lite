import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const distDir = path.resolve('dist');

const PLATFORMS = [
  {
    name: 'ChatGPT',
    url: 'https://chatgpt.com/c/indicator-test',
    turn: (text, id) =>
      `<article data-turn-key="${id}"><div data-message-author-role="user"><div data-user-message-bubble>${text}</div></div><div data-message-author-role="assistant">回复 ${text}</div></article>`,
    wrap: (body) =>
      `<main data-app-shell-active-page="true"><div data-app-action-timeline-scroll style="height:700px;overflow-y:auto">${body}</div></main>`,
  },
  {
    name: 'Claude',
    url: 'https://claude.ai/chat/indicator-test',
    turn: (text, id) =>
      `<article data-turn-key="${id}"><div data-testid="user-message">${text}</div><div class="font-claude-message">回复 ${text}</div></article>`,
    wrap: (body) =>
      `<main><div data-autoscroll-container="true" style="height:700px;overflow-y:auto">${body}</div></main>`,
  },
  {
    name: 'Gemini',
    url: 'https://gemini.google.com/app/indicator-test',
    turn: (text, id) =>
      `<article id="${id}"><div><section data-test-id="user-query"><div data-testid="user-prompt-content">${text}</div></section><section data-test-id="model-response">回复 ${text}</section></div></article>`,
    wrap: (body) =>
      `<main><div data-chat-scrollport style="display:block;height:700px;overflow-y:auto">${body}</div></main>`,
  },
  {
    name: 'Grok',
    url: 'https://grok.com/c/indicator-test',
    turn: (text, id) =>
      `<article id="response-${id}"><div data-testid="user-message" class="message-bubble"><span data-bubble-text>${text}</span></div><div data-testid="assistant-message" class="message-bubble">回复 ${text}</div></article>`,
    wrap: (body) =>
      `<div id="grok-app-root"><main><div data-testid="chat-transcript-scroller" style="height:700px;overflow-y:auto">${body}</div></main></div>`,
  },
];

const buildHtml = (markup) => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; font: 16px system-ui; background: #fff; color: #111; }
    article { padding: 24px; min-height: 420px; border-bottom: 1px solid #eee; }
  </style>
</head>
<body>${markup}</body>
</html>`;

async function injectDist(page, contentJs, tokensCss, initialStorage = {}) {
  await page.addStyleTag({ content: tokensCss });
  await page.evaluate((store) => {
    const syncData = { ...store };
    const listeners = [];
    window.__setSync = (patch) => {
      const changes = {};
      for (const [k, v] of Object.entries(patch)) {
        changes[k] = { oldValue: syncData[k], newValue: v };
        syncData[k] = v;
      }
      for (const fn of listeners) fn(changes, 'sync');
    };
    globalThis.chrome = {
      runtime: {
        id: 'test-ext',
        lastError: null,
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage(_msg, cb) { cb?.({}); return Promise.resolve({}); },
        getURL: (p) => `chrome-extension://test-ext/${p ?? ''}`,
      },
      storage: {
        sync: {
          get(keys, cb) {
            const out = {};
            if (keys && typeof keys === 'object') {
              for (const [k, def] of Object.entries(keys)) out[k] = k in syncData ? syncData[k] : def;
            } else {
              Object.assign(out, syncData);
            }
            cb?.(out);
            return Promise.resolve(out);
          },
          set(patch, cb) {
            window.__setSync(patch);
            cb?.();
            return Promise.resolve();
          },
        },
        local: {
          get(_k, cb) { cb?.({}); return Promise.resolve({}); },
          set(_p, cb) { cb?.(); return Promise.resolve(); },
        },
        onChanged: {
          addListener(fn) { listeners.push(fn); },
          removeListener(fn) {
            const i = listeners.indexOf(fn);
            if (i >= 0) listeners.splice(i, 1);
          },
        },
      },
    };
  }, initialStorage);
  await page.addScriptTag({ content: contentJs });
}

test('active and hovered timeline nodes use platform accent color with hover scale and no gliding overlay', { timeout: 90000 }, async () => {
  const [contentJs, tokensCss] = await Promise.all([
    fs.readFile(path.join(distDir, 'content.js'), 'utf8'),
    fs.readFile(path.join(distDir, 'tokens.css'), 'utf8'),
  ]);

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const platform of PLATFORMS) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await page.route('https://**/*', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: buildHtml(
            platform.wrap(
              [
                platform.turn('第一条消息', 't1'),
                platform.turn('第二条消息', 't2'),
                platform.turn('第三条消息', 't3'),
              ].join(''),
            ),
          ),
        }),
      );
      await page.goto(platform.url);
      await injectDist(page, contentJs, tokensCss);
      await page.waitForSelector('.timeline-dot.active');

      // 1. No gliding indicator overlay exists; active dot uses platform accent color directly.
      const initial = await page.evaluate(() => {
        const ind = document.querySelector('.gv-timeline-active-indicator');
        const dots = [...document.querySelectorAll('.timeline-dot')];
        const activeDot = document.querySelector('.timeline-dot.active');
        const idleDot = dots.find((d) => !d.classList.contains('active'));
        const activeCs = getComputedStyle(activeDot, '::after');
        const idleCs = getComputedStyle(idleDot, '::after');
        return {
          hasOverlay: !!ind,
          activeBg: activeCs.backgroundColor,
          idleBg: idleCs.backgroundColor,
          transitionProperty: activeCs.transitionProperty,
          transitionDuration: activeCs.transitionDuration,
        };
      });
      assert.equal(initial.hasOverlay, false, `${platform.name}: no gliding overlay indicator`);
      assert.notEqual(initial.activeBg, initial.idleBg, `${platform.name}: active dot uses distinct accent color`);
      assert.match(initial.transitionProperty, /background-color/, `${platform.name}: active dot fades color`);
      assert.match(initial.transitionProperty, /transform/, `${platform.name}: dot animates hover scale`);

      // 2. Hovering a dots node paints it in accent color AND scales it up (~1.25x).
      const lastDot = page.locator('.timeline-dot').last();
      await lastDot.hover();
      await page.waitForTimeout(200);
      const hovered = await page.evaluate(() => {
        const target = document.querySelectorAll('.timeline-dot')[2];
        const cs = getComputedStyle(target, '::after');
        const m = cs.transform.match(/^matrix\(([^,]+),/);
        return {
          bg: cs.backgroundColor,
          scale: m ? parseFloat(m[1]) : 1,
        };
      });
      assert.equal(hovered.bg, initial.activeBg, `${platform.name}: hovered dot uses platform accent color`);
      assert.ok(hovered.scale >= 1.2 && hovered.scale <= 1.3, `${platform.name}: hovered dot scales up (~1.25x, got ${hovered.scale})`);

      // 3. Clicking switches active dot directly (old fades to idle, new stays accent).
      await lastDot.click();
      await page.waitForFunction(() => !document.querySelector('.gv-navigation-veil'));
      await page.mouse.move(10, 10);
      await page.waitForTimeout(200);
      const afterClick = await page.evaluate(() => {
        const dots = [...document.querySelectorAll('.timeline-dot')];
        const activeDot = document.querySelector('.timeline-dot.active');
        return {
          activeIndex: activeDot.dataset.markerIndex,
          firstBg: getComputedStyle(dots[0], '::after').backgroundColor,
          lastBg: getComputedStyle(dots[2], '::after').backgroundColor,
        };
      });
      assert.equal(afterClick.activeIndex, '2', `${platform.name}: last dot became active`);
      assert.equal(afterClick.firstBg, initial.idleBg, `${platform.name}: previous dot faded back to idle color`);
      assert.equal(afterClick.lastBg, initial.activeBg, `${platform.name}: newly active dot shows accent color`);

      // 4. Appending a new turn lights up the new dot in accent color.
      await page.evaluate((newTurnHtml) => {
        const scroller =
          document.querySelector('[data-app-action-timeline-scroll]') ||
          document.querySelector('[data-autoscroll-container="true"]') ||
          document.querySelector('[data-chat-scrollport]') ||
          document.querySelector('[data-testid="chat-transcript-scroller"]');
        scroller.insertAdjacentHTML('beforeend', newTurnHtml);
        scroller.scrollTop = scroller.scrollHeight;
      }, platform.turn('第四条新消息', 't4'));
      await page.waitForFunction(() => document.querySelectorAll('.timeline-dot').length === 4);
      await page.waitForTimeout(200);
      const afterAppend = await page.evaluate(() => {
        const dots = [...document.querySelectorAll('.timeline-dot')];
        const activeDot = document.querySelector('.timeline-dot.active');
        return {
          count: dots.length,
          activeIndex: activeDot.dataset.markerIndex,
          activeBg: getComputedStyle(activeDot, '::after').backgroundColor,
        };
      });
      assert.equal(afterAppend.count, 4, `${platform.name}: 4th dot added`);
      assert.equal(afterAppend.activeIndex, '3', `${platform.name}: newly appended turn becomes active`);
      assert.equal(afterAppend.activeBg, initial.activeBg, `${platform.name}: new active dot uses accent color`);

      // 5. Verify Ruler & Compact active accent colors on Gemini.
      if (platform.name === 'Gemini') {
        for (const style of ['ruler', 'compact', 'dots']) {
          for (const side of ['left', 'right']) {
            await page.evaluate(
              ({ nextStyle, nextSide }) => {
                window.__setSync({
                  geminiTimelineStyle: nextStyle,
                  geminiTimelineSide: nextSide,
                });
              },
              { nextStyle: style, nextSide: side },
            );
            await page.waitForTimeout(120);
            const activeBg = await page.evaluate(() =>
              getComputedStyle(document.querySelector('.timeline-dot.active'), '::after').backgroundColor,
            );
            assert.equal(activeBg, initial.activeBg, `Gemini ${style}/${side}: active node uses accent color`);
          }
        }
      }

      await context.close();
    }

    // 6. Reduced motion disables transitions.
    const rmContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce',
    });
    const rmPage = await rmContext.newPage();
    await rmPage.route('https://**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: buildHtml(
          PLATFORMS[2].wrap(
            [PLATFORMS[2].turn('第一条', 'r1'), PLATFORMS[2].turn('第二条', 'r2')].join(''),
          ),
        ),
      }),
    );
    await rmPage.goto(PLATFORMS[2].url);
    await injectDist(rmPage, contentJs, tokensCss);
    await rmPage.waitForSelector('.timeline-dot.active');
    const rmDuration = await rmPage.evaluate(() =>
      getComputedStyle(document.querySelector('.timeline-dot.active'), '::after').transitionDuration,
    );
    assert.equal(rmDuration, '0s', 'prefers-reduced-motion disables dot transitions');
    await rmContext.close();
  } finally {
    await browser.close();
  }
});

test('hovering previous timeline nodes stays stable during post-send streaming and dense sweeps', { timeout: 60000 }, async () => {
  const [contentJs, tokensCss] = await Promise.all([
    fs.readFile(path.join(distDir, 'content.js'), 'utf8'),
    fs.readFile(path.join(distDir, 'tokens.css'), 'utf8'),
  ]);

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const platform = PLATFORMS[2]; // Gemini
    for (const style of ['dots', 'ruler']) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await page.route('https://**/*', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: buildHtml(
            platform.wrap(
              [
                platform.turn('第一条消息', 's1'),
                platform.turn('第二条消息', 's2'),
                platform.turn('第三条消息', 's3'),
                platform.turn('第四条消息', 's4'),
              ].join(''),
            ),
          ),
        }),
      );
      await page.goto(platform.url);
      await injectDist(page, contentJs, tokensCss, { geminiTimelineStyle: style });
      await page.waitForSelector('.timeline-dot.active');

      // Append a newly sent turn with immediate continuous streaming (every 60ms).
      await page.evaluate((newTurnHtml) => {
        const scroller = document.querySelector('[data-chat-scrollport]');
        scroller.insertAdjacentHTML('beforeend', newTurnHtml);
        scroller.scrollTop = scroller.scrollHeight;
        const reply = scroller.querySelector('#s5 [data-test-id="model-response"]');
        let n = 0;
        const timer = setInterval(() => {
          n++;
          reply.textContent += ` 片段${n}`;
          scroller.scrollTop = scroller.scrollHeight;
          if (n >= 10) clearInterval(timer);
        }, 60);
      }, platform.turn('第五条新消息', 's5'));

      // Turn count change must flush promptly instead of being starved by streaming mutations.
      await page.waitForFunction(() => document.querySelectorAll('.timeline-dot').length === 5, null, { timeout: 200 });
      await page.waitForTimeout(220);

      // Click earlier dot 0 (giving it focus), then hover later dot 1 while streaming triggers
      // refreshCurrent(): hovered dot 1 must stay active in the tooltip rather than jumping back to focused dot 0.
      await page.locator('.timeline-dot').nth(0).click();
      await page.waitForFunction(() => !document.querySelector('.gv-navigation-veil'));
      const dot1Box = await page.locator('.timeline-dot').nth(1).boundingBox();
      await page.mouse.move(dot1Box.x + dot1Box.width / 2, dot1Box.y + dot1Box.height / 2);
      await page.waitForFunction(
        () =>
          document.querySelector('#gemini-timeline-tooltip')?.classList.contains('visible') &&
          document.querySelector('#gemini-timeline-tooltip .gv-timeline-ruler-prompt')?.textContent === '第二条消息',
      );

      // Continue streaming during hover so recalc + refreshCurrent() run while dot 0 has focus and dot 1 has hover.
      const stability = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const bar = document.querySelector('.gemini-timeline-bar');
            const tip = document.querySelector('#gemini-timeline-tooltip');
            const reply = document.querySelector('#s5 [data-test-id="model-response"]');
            let extra = 0;
            const streamTimer = setInterval(() => {
              extra++;
              reply.textContent += ` 续流${extra}`;
              if (extra >= 6) clearInterval(streamTimer);
            }, 60);
            let sameDotMouseOuts = 0;
            const onOut = (e) => {
              const from = e.target?.closest?.('.timeline-dot');
              const to = e.relatedTarget?.closest?.('.timeline-dot');
              if (from && from === to) sameDotMouseOuts++;
            };
            bar.addEventListener('mouseout', onOut);
            let visibleDropped = false;
            const tipObserver = new MutationObserver(() => {
              if (!tip.classList.contains('visible')) visibleDropped = true;
            });
            tipObserver.observe(tip, { attributes: true, attributeFilter: ['class'] });
            const hoveredIndices = new Set();
            const promptTexts = new Set();
            const t0 = performance.now();
            const tick = () => {
              const hovered = bar.querySelector('.timeline-dot:hover');
              hoveredIndices.add(hovered?.dataset.markerIndex ?? 'none');
              promptTexts.add(tip.querySelector('.gv-timeline-ruler-prompt')?.textContent ?? '');
              if (performance.now() - t0 < 550) requestAnimationFrame(tick);
              else {
                clearInterval(streamTimer);
                bar.removeEventListener('mouseout', onOut);
                tipObserver.disconnect();
                resolve({
                  hoveredIndices: [...hoveredIndices],
                  promptTexts: [...promptTexts],
                  sameDotMouseOuts,
                  visibleDropped,
                  dot0Focused: document.activeElement === bar.querySelectorAll('.timeline-dot')[0],
                  rulerCrestWidth:
                    bar.classList.contains('gv-timeline-style-ruler')
                      ? bar.querySelectorAll('.timeline-dot')[1].style.getPropertyValue('--gv-timeline-ruler-width')
                      : null,
                });
              }
            };
            requestAnimationFrame(tick);
          }),
      );

      assert.equal(stability.dot0Focused, true, `${style}: earlier dot 0 still holds focus`);
      assert.deepEqual(stability.hoveredIndices, ['1'], `${style}: previous dot keeps uninterrupted :hover during streaming`);
      assert.deepEqual(stability.promptTexts, ['第二条消息'], `${style}: streaming refreshCurrent keeps hovered dot 1 instead of jumping back to focused dot 0`);
      assert.equal(stability.sameDotMouseOuts, 0, `${style}: ::after does not fire spurious same-dot mouseout`);
      assert.equal(stability.visibleDropped, false, `${style}: tooltip stays visible without class flicker`);
      if (style === 'ruler') {
        assert.equal(stability.rulerCrestWidth, '32px', 'ruler: wave crest stays anchored on hovered previous tick');
      }

      // Sweeping from dot 1 to dot 0 must keep .visible continuously (observed via MutationObserver)
      // and update tooltip content to the destination dot.
      const dot0Box = await page.locator('.timeline-dot').nth(0).boundingBox();
      await page.evaluate(() => {
        const tip = document.querySelector('#gemini-timeline-tooltip');
        window.__sweepVisibleDropped = false;
        window.__sweepObserver = new MutationObserver(() => {
          if (!tip.classList.contains('visible')) window.__sweepVisibleDropped = true;
        });
        window.__sweepObserver.observe(tip, { attributes: true, attributeFilter: ['class'] });
      });
      await page.mouse.move(dot0Box.x + dot0Box.width / 2, dot0Box.y + dot0Box.height / 2, { steps: 6 });
      await page.waitForTimeout(60);
      const sweepResult = await page.evaluate(() => {
        window.__sweepObserver.disconnect();
        const tip = document.querySelector('#gemini-timeline-tooltip');
        return {
          visibleDropped: window.__sweepVisibleDropped,
          visibleNow: tip.classList.contains('visible'),
          prompt: tip.querySelector('.gv-timeline-ruler-prompt')?.textContent ?? '',
        };
      });
      assert.equal(sweepResult.visibleDropped, false, `${style}: sweeping between dots never removes .visible`);
      assert.equal(sweepResult.visibleNow, true, `${style}: tooltip remains visible on destination dot`);
      assert.equal(sweepResult.prompt, '第一条消息', `${style}: tooltip content updated to destination dot 0`);

      await context.close();
    }

    // Dense (>21 turns, fractional gap) hit-boxes must have zero dead hover gaps between adjacent dots.
    const denseContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const densePage = await denseContext.newPage();
    const turns = Array.from({ length: 26 }, (_, i) => platform.turn(`消息 ${i + 1}`, `d${i + 1}`)).join('');
    await densePage.route('https://**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: buildHtml(platform.wrap(turns)) }),
    );
    await densePage.goto(platform.url);
    await injectDist(densePage, contentJs, tokensCss, { geminiTimelineStyle: 'dots' });
    await densePage.waitForFunction(() => document.querySelectorAll('.timeline-dot').length === 26);

    const bounds = await densePage.evaluate(() => {
      const dots = [...document.querySelectorAll('.timeline-dot')];
      const first = dots[2].getBoundingClientRect();
      const last = dots[8].getBoundingClientRect();
      return { x: first.left + first.width / 2, yStart: Math.ceil(first.top + 2), yEnd: Math.floor(last.bottom - 2) };
    });
    let deadPixels = 0;
    for (let y = bounds.yStart; y <= bounds.yEnd; y += 1) {
      await densePage.mouse.move(bounds.x, y);
      const hasHover = await densePage.evaluate(() => !!document.querySelector('.timeline-dot:hover'));
      if (!hasHover) deadPixels++;
    }
    assert.equal(deadPixels, 0, 'dense fractional-gap timeline has zero dead hover pixels between adjacent dots');
    await denseContext.close();

    // Hover lower half of ruler tick first, then append a new turn with mouse stationary:
    // once recentering slides the next tick under the cursor, longest 32px crest and tooltip must stay aligned.
    const rulerShiftContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    const rulerShiftPage = await rulerShiftContext.newPage();
    await rulerShiftPage.route('https://**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: buildHtml(
          platform.wrap(
            [
              platform.turn('第一条消息', 'rs1'),
              platform.turn('第二条消息', 'rs2'),
              platform.turn('第三条消息', 'rs3'),
              platform.turn('第四条消息', 'rs4'),
            ].join(''),
          ),
        ),
      }),
    );
    await rulerShiftPage.goto(platform.url);
    await injectDist(rulerShiftPage, contentJs, tokensCss, { geminiTimelineStyle: 'ruler' });
    await rulerShiftPage.waitForSelector('.timeline-dot.active');

    // Park stationary pointer in the lower half of tick 1 (第二条消息) before appending turn 5.
    const tick1Box = await rulerShiftPage.locator('.timeline-dot').nth(1).boundingBox();
    await rulerShiftPage.mouse.move(tick1Box.x + tick1Box.width / 2, tick1Box.y + tick1Box.height - 2);
    await rulerShiftPage.waitForFunction(
      () =>
        document.querySelector('#gemini-timeline-tooltip .gv-timeline-ruler-prompt')?.textContent === '第二条消息' &&
        document.querySelectorAll('.timeline-dot')[1].style.getPropertyValue('--gv-timeline-ruler-width') === '32px',
    );

    // Append turn 5 without moving the mouse; ticks shift up by 7px so tick 2 (第三条消息) slides under the cursor.
    await rulerShiftPage.evaluate((newTurnHtml) => {
      const scroller = document.querySelector('[data-chat-scrollport]');
      scroller.insertAdjacentHTML('beforeend', newTurnHtml);
      scroller.scrollTop = scroller.scrollHeight;
    }, platform.turn('第五条消息', 'rs5'));
    await rulerShiftPage.waitForFunction(() => document.querySelectorAll('.timeline-dot').length === 5);
    await rulerShiftPage.waitForTimeout(260);

    const alignedAfterShift = await rulerShiftPage.evaluate(() => {
      const dots = [...document.querySelectorAll('.timeline-dot')];
      const hovered = document.querySelector('.timeline-dot:hover');
      const crest = dots.find((d) => d.style.getPropertyValue('--gv-timeline-ruler-width') === '32px');
      const tipPrompt = document.querySelector('#gemini-timeline-tooltip .gv-timeline-ruler-prompt')?.textContent ?? '';
      return {
        hoveredIndex: hovered?.dataset.markerIndex ?? null,
        hoveredLabel: hovered?.getAttribute('aria-label') ?? null,
        crestIndex: crest?.dataset.markerIndex ?? null,
        crestLabel: crest?.getAttribute('aria-label') ?? null,
        tipPrompt,
      };
    });
    assert.equal(alignedAfterShift.hoveredIndex, '2', 'recentering slid tick 2 under the stationary mouse');
    assert.equal(
      alignedAfterShift.crestIndex,
      alignedAfterShift.hoveredIndex,
      'longest 32px ruler tick stays aligned with the live hovered tick after layout shift',
    );
    assert.equal(
      alignedAfterShift.tipPrompt,
      alignedAfterShift.crestLabel,
      'ruler tooltip and longest 32px crest point to the exact same message',
    );
    await rulerShiftContext.close();
  } finally {
    await browser.close();
  }
});

test('Gemini restores the correct markers after back, forward and reload', { timeout: 30000 }, async () => {
  const content = await fs.readFile(path.join(distDir, 'content.js'), 'utf8');
  const css = await fs.readFile(path.join(distDir, 'tokens.css'), 'utf8');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const gemini = PLATFORMS.find(site => site.name === 'Gemini');
    const thread = (...texts) => gemini.wrap(texts.map((text, i) =>
      gemini.turn(text, String(i + 1).padStart(16, '0'))).join(''));
    const a = thread('第一段提问');
    const b = thread('第二段提问', '追问', '最后一问');
    await page.route('https://gemini.google.com/app/*', route => route.fulfill({
      contentType: 'text/html', body: buildHtml(route.request().url().endsWith('/b') ? b : a),
    }));
    const verify = async labels => {
      await page.waitForFunction(expected => {
        const dots = [...document.querySelectorAll('.timeline-dot')];
        return document.querySelectorAll('.gemini-timeline-bar').length === 1 &&
          dots.length === expected.length && dots.every((dot, i) =>
            dot.getAttribute('aria-label') === expected[i] && dot.getBoundingClientRect().height > 0);
      }, labels, { timeout: 4000 });
    };
    await page.goto('https://gemini.google.com/app/a');
    await injectDist(page, content, css);
    await verify(['第一段提问']);
    await page.evaluate(({ a, b }) => {
      const render = () => {
        document.querySelector('main').remove();
        setTimeout(() => document.body.insertAdjacentHTML('afterbegin', location.pathname.endsWith('/b') ? b : a), 80);
      };
      window.addEventListener('popstate', render);
      history.pushState({}, '', '/app/b');
      render();
    }, { a, b });
    const labels = ['第二段提问', '追问', '最后一问'];
    await verify(labels);
    await page.goBack();
    await verify(['第一段提问']);
    await page.goForward();
    await verify(labels);
    await page.reload();
    await injectDist(page, content, css);
    await verify(labels);
    await page.locator('.timeline-dot').last().click();
    await page.waitForFunction(() => document.querySelector('[data-chat-scrollport]').scrollTop > 300);
  } finally {
    await browser.close();
  }
});

test('Gemini recovers the first visible turn without a reload', { timeout: 30000 }, async () => {
  const content = await fs.readFile(path.join(distDir, 'content.js'), 'utf8');
  const css = await fs.readFile(path.join(distDir, 'tokens.css'), 'utf8');
  const gemini = PLATFORMS.find(site => site.name === 'Gemini');
  const markup = gemini.wrap(gemini.turn('首条提问', '0123456789abcdef'));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const mode of ['hidden', 'late-id', 'hidden-draft', 'url-first', 'message-first']) {
      const page = await browser.newPage();
      const draft = !['hidden', 'late-id'].includes(mode);
      await page.route('https://gemini.google.com/**', route => route.fulfill({
        contentType: 'text/html',
        body: buildHtml('<style>.loading { display: none }</style><div id="host"></div>'),
      }));
      await page.goto('https://gemini.google.com/app' + (draft ? '' : '/existing'));
      await page.evaluate(() => {
        const observe = MutationObserver.prototype.observe;
        MutationObserver.prototype.observe = function (target, options) {
          if (target === document.body && options?.attributeFilter?.includes('hidden')) {
            window.turnFilter = options.attributeFilter;
          }
          return observe.call(this, target, options);
        };
      });
      await injectDist(page, content, css);
      await page.waitForSelector('.gemini-timeline-bar', { state: 'attached' });
      const promote = () => page.evaluate(() => history.replaceState({}, '', '/app/new-id'));
      if (mode === 'url-first') await promote();
      await page.evaluate(({ mode, markup }) => {
        const host = document.querySelector('#host');
        if (mode.startsWith('hidden')) host.className = 'loading';
        host.innerHTML = mode === 'late-id' ? markup.replace('data-test-id="user-query"', '') : markup;
      }, { mode, markup });
      if (mode === 'hidden-draft') await promote();
      if (mode.startsWith('hidden') || mode === 'late-id') {
        // Let both the route poll and the ordinary mutation debounce finish before revealing the turn.
        await page.waitForTimeout(850);
        assert.equal(await page.locator('.timeline-dot').count(), 0, mode);
        await page.evaluate(mode => {
          if (mode === 'late-id') document.querySelector('section').setAttribute('data-test-id', 'user-query');
          else document.querySelector('#host').classList.remove('loading');
        }, mode);
      }
      await page.locator('.timeline-dot[aria-label="首条提问"]').waitFor({ state: 'visible', timeout: 2500 });
      if (mode === 'message-first') await promote();
      if (draft) await page.waitForTimeout(550);
      assert.equal(await page.locator('.gemini-timeline-bar').count(), 1, mode);
      assert.equal(await page.locator('.timeline-dot').count(), 1, mode);
      assert.ok(await page.locator('.timeline-dot[aria-label="首条提问"]').isVisible(), mode);
      assert.deepEqual(await page.evaluate(() => window.turnFilter), ['style', 'hidden'], mode);
      if (mode === 'hidden') {
        // Same URL, but the host replaces the transcript and reveals it later.
        await page.evaluate(() => {
          const host = document.querySelector('#host');
          host.className = 'loading';
          host.innerHTML = host.innerHTML.replaceAll('首条提问', '重新挂载');
        });
        await page.waitForFunction(() => !document.querySelector('.timeline-dot'), null, { timeout: 2500 });
        await page.evaluate(() => document.querySelector('#host').classList.remove('loading'));
        await page.locator('.timeline-dot[aria-label="重新挂载"]').waitFor({ state: 'visible', timeout: 2500 });
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('Gemini loads timeline when opening a Notebook conversation in the Angular layout and after reloading into the new layout', { timeout: 30000 }, async () => {
  const content = await fs.readFile(path.join(distDir, 'content.js'), 'utf8');
  const css = await fs.readFile(path.join(distDir, 'tokens.css'), 'utf8');
  const gemini = PLATFORMS.find(site => site.name === 'Gemini');
  const legacyTurn = (text, id) => `
    <div id="${id}" style="min-height:420px;padding:24px;border-bottom:1px solid #eee">
      <user-query style="display:block">
        <span class="user-query-bubble-with-background">
          <div class="query-text">
            <h5 class="cdk-visually-hidden">你说 ${text}</h5>
            <p class="query-text-line" aria-hidden="true"><span>${text}</span></p>
          </div>
        </span>
      </user-query>
      <model-response style="display:block">回复 ${text}</model-response>
    </div>`;
  const legacyAttachmentTurn = (id) => `
    <div id="${id}" style="min-height:420px;padding:24px;border-bottom:1px solid #eee">
      <user-query style="display:block">
        <div class="file-preview-container">
          <button aria-label="以灯箱形式显示上传的图片"><img data-test-id="uploaded-img" alt="所上传图片的预览图"></button>
        </div>
      </user-query>
      <model-response style="display:block">图片解析</model-response>
    </div>`;
  const legacyThread = `
    <bard-sidenav-content style="display:block;margin-left:288px">
      <infinite-scroller data-test-id="chat-history-container" style="display:block;height:700px;overflow-y:auto">
        ${legacyTurn('模式匹配和自再现如果要出题会怎么考？', 'cfb42f4dc8935688')}
        ${legacyAttachmentTurn('5add85162db7c5d4')}
        ${legacyTurn('感觉都不太会', '6ad360cb9fa1072e')}
      </infinite-scroller>
    </bard-sidenav-content>`;
  const modernThread = gemini.wrap([
    gemini.turn('模式匹配和自再现如果要出题会怎么考？', 'cfb42f4dc8935688'),
    gemini.turn('追问谐振腔稳定性条件', '5add85162db7c5d4'),
    gemini.turn('感觉都不太会', '6ad360cb9fa1072e'),
  ].join(''));

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://gemini.google.com/**', route => route.fulfill({
      contentType: 'text/html',
      body: buildHtml(route.request().url().includes('/notebook/') ? '<bard-sidenav-content><div id="notebook-root"><h1>激光原理</h1></div></bard-sidenav-content>' : modernThread),
    }));
    await page.goto('https://gemini.google.com/u/1/notebook/6bc1b816-b34b-46a0-ad8c-a27bbf4be101');
    await injectDist(page, content, css);
    await page.waitForSelector('.gemini-timeline-bar.gv-timeline-empty', { state: 'attached' });

    // SPA navigation from Notebook to a conversation renders the Angular infinite-scroller/user-query transcript.
    await page.evaluate((markup) => {
      history.pushState({}, '', '/u/1/app/0863519b1d3f8f2a');
      document.querySelector('bard-sidenav-content').outerHTML = markup;
    }, legacyThread);

    await page.waitForFunction(() => {
      const dots = [...document.querySelectorAll('.timeline-dot')];
      return document.querySelectorAll('.gemini-timeline-bar').length === 1 &&
        dots.length === 3 &&
        dots.every(dot => dot.getBoundingClientRect().height > 0);
    }, null, { timeout: 4000 });

    const labels = await page.evaluate(() => [...document.querySelectorAll('.timeline-dot')].map(d => d.getAttribute('aria-label')));
    assert.equal(labels[0], '模式匹配和自再现如果要出题会怎么考？');
    assert.ok(labels[1] === '[Attachment]' || labels[1] === '【附件】', `unexpected attachment label: ${labels[1]}`);
    assert.equal(labels[2], '感觉都不太会');

    await page.locator('.timeline-dot').last().click();
    await page.waitForFunction(() => document.querySelector('infinite-scroller[data-test-id="chat-history-container"]').scrollTop > 300);

    // Reloading the same URL serves the new [data-chat-scrollport] transcript layout and still works.
    await page.reload();
    await injectDist(page, content, css);
    await page.waitForFunction(() => {
      const dots = [...document.querySelectorAll('.timeline-dot')];
      return dots.length === 3 &&
        dots[0].getAttribute('aria-label') === '模式匹配和自再现如果要出题会怎么考？' &&
        dots[2].getAttribute('aria-label') === '感觉都不太会' &&
        dots.every(dot => dot.getBoundingClientRect().height > 0);
    }, null, { timeout: 4000 });
    await page.locator('.timeline-dot').last().click();
    await page.waitForFunction(() => document.querySelector('[data-chat-scrollport]').scrollTop > 300);
  } finally {
    await browser.close();
  }
});
