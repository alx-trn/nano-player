/* Nano Player pour iPhone : gestes tactiles sur l'écran (chargé après app.js).
   - glisser vers le haut / le bas sur l'écran fait défiler les menus (gauche / droite dans Cover Flow) ;
   - appui long sur un titre ouvre ses options (comme le clic droit sur ordinateur). */
'use strict';

(function () {
  const lcd = document.getElementById('lcd');
  const STEP = 22; // pixels de glissé par ligne
  let g = null;
  let swallowClick = false;

  lcd.addEventListener('pointerdown', (e) => {
    const s = current();
    if (!s || s.kind === 'game') return;
    g = { x: e.clientX, y: e.clientY, acc: 0, moved: false, long: null, cf: s.kind === 'coverflow' };
    const row = e.target.closest('.row');
    if (row && s.kind === 'list') {
      g.long = setTimeout(() => {
        const it = itemsOf(s)[Number(row.dataset.i)];
        if (it && it.track && !held()) {
          swallowClick = true;
          click();
          push(trackOptions(it.track));
        }
      }, 550);
    }
  });
  lcd.addEventListener('pointermove', (e) => {
    if (!g) return;
    const s = current();
    if (!s || ['nowplaying', 'lyrics', 'message'].includes(s.kind)) return;
    const dx = e.clientX - g.x; const dy = e.clientY - g.y;
    const d = g.cf ? -dx : -dy;
    if (!g.moved && Math.abs(d) > 8) { g.moved = true; clearTimeout(g.long); }
    if (!g.moved) return;
    const scale = lcd.getBoundingClientRect().width / lcd.offsetWidth || 1;
    const steps = Math.trunc((d / scale - g.acc * STEP) / STEP);
    if (steps) { g.acc += steps; scroll(steps); }
  });
  const end = () => {
    if (!g) return;
    clearTimeout(g.long);
    if (g.moved) swallowClick = true;
    g = null;
    setTimeout(() => { swallowClick = false; }, 350);
  };
  lcd.addEventListener('pointerup', end);
  lcd.addEventListener('pointercancel', end);
  // Après un glissé ou un appui long, on n'ouvre pas la ligne touchée.
  lcd.addEventListener('click', (e) => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; } }, true);
  // Pas de menu contextuel du système sur les pochettes.
  lcd.addEventListener('contextmenu', (e) => e.preventDefault(), true);
})();
