// Scroll follows the reader directly, so reversing direction reverses the motion.
export function setupStoryMotion() {
  const journey = document.querySelector('.story-journey');
  if (!journey) return () => {};

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const leaves = [...journey.querySelectorAll('.growing-leaf')];
  const stem = journey.querySelector('.growing-stem');
  const halo = journey.querySelector('.growth-halo');
  const steps = [...journey.querySelectorAll('.journey-step')];
  let frame = 0;

  function update() {
    frame = 0;
    if (!journey.isConnected) return;
    const bounds = journey.getBoundingClientRect();
    const progress = Math.max(0, Math.min(1, (innerHeight * .72 - bounds.top) / (bounds.height - innerHeight * .2)));
    stem.style.transform = reduced.matches ? 'none' : `scaleY(${.94 + progress * .06})`;
    halo.style.transform = reduced.matches ? 'none' : `scale(${.94 + progress * .12}) rotate(${progress * 16}deg)`;
    leaves.forEach((leaf, index) => {
      const growth = Math.max(0, Math.min(1, (progress - index * .12) / .52));
      leaf.style.opacity = reduced.matches ? '1' : String(.22 + growth * .78);
      leaf.style.transform = reduced.matches ? 'none' : `scale(${.9 + growth * .1}) rotate(${(1 - growth) * (index % 2 ? -14 : 14)}deg)`;
    });
    const stage = Math.min(steps.length - 1, Math.floor(progress * steps.length));
    steps.forEach((step, index) => step.classList.toggle('is-current', stage === index));
    journey.dataset.stage = String(stage);
  }

  function schedule() { if (!frame) frame = requestAnimationFrame(update); }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  reduced.addEventListener('change', schedule);
  update();

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    reduced.removeEventListener('change', schedule);
  };
}
