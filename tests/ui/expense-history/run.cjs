const fs = require('fs'), assert = require('assert/strict'), { chromium } = require('playwright');
(async () => {
    const { createServer } = await import('vite');
    const server = await createServer({ configFile: 'vite.history-qa.config.ts' });
    await server.listen();
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true });
    try {
        for (const theme of ['dark', 'light'])
            for (const width of [1440, 393]) {
                if (process.argv.includes('--phone-light') && (theme !== 'light' || width !== 393))
                    continue;
                const p = await browser.newPage({ viewport: { width, height: 900 } });
                await p.route('**/*', r => new URL(r.request().url()).origin === 'http://127.0.0.1:4198' ? r.continue() : r.abort());
                await p.goto('http://127.0.0.1:4198/tests/ui/expense-history/index.html?theme=' + theme);
                await p.getByRole('heading', { name: 'History · 17 records' }).waitFor();
                await p.getByRole('button', { name: 'Month', exact: true }).click();
                await p.getByRole('heading', { name: 'History · 510 records' }).waitFor();
                await p.waitForTimeout(500);
                console.log("initial", await p.locator("[data-expense-id]").count());
                const seen = new Set();
                let steps = 0;
                while (steps++ < 350) {
                    for (const id of await p.locator('[data-expense-id]').evaluateAll(es => es.filter(e => { const row = e.closest('tr'), t = e.closest('table'); if (!row || !t)
                        return false; const r = row.getBoundingClientRect(); let c = t.parentElement; while (c && !(c.scrollHeight > c.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(c).overflowY)))
                        c = c.parentElement; const b = c ? c.getBoundingClientRect() : { top: 0, bottom: innerHeight }; const top = Math.max(0, b.top, t.tHead.getBoundingClientRect().bottom); return r.top >= top - 1 && r.bottom <= Math.min(innerHeight, b.bottom) + 1; }).map(e => Number(e.dataset.expenseId))))
                        seen.add(id);
                    const info = await p.getByRole('table', { name: 'Expense history', exact: true }).evaluate(t => { let e = t.parentElement; while (e && !(e.scrollHeight > e.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(e).overflowY)))
                        e = e.parentElement; e = e || document.scrollingElement; const before = e.scrollTop; e.scrollTop = Math.min(e.scrollHeight, e.scrollTop + 100); return { before, after: e.scrollTop, max: e.scrollHeight - e.clientHeight }; });
                    await p.waitForTimeout(50);
                    if (info.after >= info.max - 2) {
                        await p.mouse.move(5, 700);
                        await p.mouse.wheel(0, 1200);
                        await p.waitForTimeout(500);
                        for (const id of await p.locator('[data-expense-id]').evaluateAll(es => es.filter(e => { const row = e.closest('tr'), t = e.closest('table'); if (!row || !t)
                            return false; const r = row.getBoundingClientRect(); let c = t.parentElement; while (c && !(c.scrollHeight > c.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(c).overflowY)))
                            c = c.parentElement; const b = c ? c.getBoundingClientRect() : { top: 0, bottom: innerHeight }; const top = Math.max(0, b.top, t.tHead.getBoundingClientRect().bottom); return r.top >= top - 1 && r.bottom <= Math.min(innerHeight, b.bottom) + 1; }).map(e => Number(e.dataset.expenseId))))
                            seen.add(id);
                        break;
                    }
                }
                await p.screenshot({ path: 'history-' + theme + '-' + width + '-' + (process.argv.includes('--baseline') ? 'before' : 'after') + '.png' });
                console.log(JSON.stringify({ theme, width, seen: seen.size, min: Math.min(...seen), max: Math.max(...seen), steps, missing: Array.from({ length: 510 }, (_, i) => i + 1).filter(id => !seen.has(id)) }));
                if (process.argv.includes('--baseline')) {
                    assert.ok(seen.size < 510, 'baseline should reproduce');
                    return;
                }
                assert.equal(seen.size, 510);
                assert.equal(Math.min(...seen), 1);
                assert.equal(Math.max(...seen), 510);
                assert.equal(await p.getByRole('table', { name: 'Expense history', exact: true }).locator('tbody').innerText().then(s => s.includes('2026-12-01')), true);
                assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
                assert.equal(await p.locator('.expense-history-print tbody tr').count(), 510);
                await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
                await p.getByRole('button', { name: 'Day', exact: true }).click();
                await p.getByRole('heading', { name: 'History · 17 records' }).waitFor();
                assert.equal(await p.locator('[data-expense-id]').count(), 17);
                await p.getByRole('button', { name: 'Week', exact: true }).click();
                await p.getByRole('heading', { name: 'History · 68 records' }).waitFor();
                let body = await p.getByRole('table', { name: 'Expense history', exact: true }).locator('tbody').innerText();
                assert.ok(body.includes('2026-12-27'));
                assert.ok(body.includes('2026-12-30'));
                await p.close();
                console.log('PASS Month 510 all reachable + print, Day17, Week68 ' + theme + ' ' + width);
            }
    }
    finally {
        await browser.close();
        await server.close();
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
