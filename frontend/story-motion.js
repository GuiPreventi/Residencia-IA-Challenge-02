const clamp = value => Math.max(0, Math.min(1, value));

// The artwork follows scroll position. Chapter text always stays readable.
export function setupStoryMotion() {
  const journey = document.querySelector('.story-journey');
  if (!journey) return () => {};

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const leaves = [...journey.querySelectorAll('.growing-leaf')];
  const stem = journey.querySelector('.growing-stem');
  const halo = journey.querySelector('.growth-halo');
  const steps = [...journey.querySelectorAll('.journey-step')];
  const links = [...journey.querySelectorAll('.journey-chapters a')];
  let frame = 0;
  let activeStage;
  let lastProgress;

  function setStage(stage) {
    if (stage === activeStage) return;
    steps[activeStage]?.classList.remove('is-current');
    links[activeStage]?.removeAttribute('aria-current');
    steps[stage].classList.add('is-current');
    links[stage].setAttribute('aria-current', 'step');
    journey.dataset.stage = String(stage);
    activeStage = stage;
  }

  function setGrowth(progress) {
    if (Math.abs(progress - lastProgress) < .002 && progress !== 0 && progress !== 1) return;
    lastProgress = progress;
    stem.style.clipPath = `inset(${78 * (1 - progress)}% 0 0)`;
    halo.style.transform = `scale(${.94 + progress * .06})`;
    leaves.forEach((leaf, index) => {
      const growth = clamp((progress - .04 - index * .16) / .28);
      leaf.style.opacity = String(growth);
      leaf.style.transform = `scale(${.58 + growth * .42}) rotate(${(1 - growth) * (index % 2 ? 13 : -13)}deg)`;
    });
  }

  function update() {
    frame = 0;
    if (!journey.isConnected) return;
    const bounds = journey.getBoundingClientRect();
    // A chapter anchor may stop at the page end before it can reach the top.
    const readingLine = Math.min(innerHeight * .5, steps[0].offsetHeight * .88);
    const stage = steps.findIndex(step => step.getBoundingClientRect().bottom > readingLine);
    setStage(bounds.bottom <= innerHeight || stage < 0 ? steps.length - 1 : stage);

    if (!reduced.matches) {
      const progress = clamp((innerHeight * .8 - bounds.top) / Math.max(1, bounds.height - innerHeight * .15));
      if (progress !== lastProgress) setGrowth(progress);
    }
  }

  function updatePreference() {
    lastProgress = undefined;
    if (reduced.matches) {
      stem.style.removeProperty('clip-path');
      halo.style.removeProperty('transform');
      for (const leaf of leaves) {
        leaf.style.removeProperty('opacity');
        leaf.style.removeProperty('transform');
      }
    }
    schedule();
  }

  function schedule() { if (!frame) frame = requestAnimationFrame(update); }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  reduced.addEventListener('change', updatePreference);
  update();

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    reduced.removeEventListener('change', updatePreference);
  };
}
