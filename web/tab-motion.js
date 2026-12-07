export function animateTabPanel(panel, direction, { fade = true } = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  return panel.animate?.([
    { transform: `translateX(${direction * 32}px)`, opacity: fade ? .6 : 1 },
    { transform: 'translateX(0)', opacity: 1 },
  ], { duration: 200, easing: 'cubic-bezier(.2,.7,.3,1)' });
}
