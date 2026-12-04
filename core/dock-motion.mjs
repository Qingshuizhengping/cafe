const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const resist = (distance, size) => distance * size * .55 / (size + .55 * distance);

export function attachDockMotion(dock) {
  const buttons = Array.from(dock.querySelectorAll('button'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let position = 0;
  let velocity = 0;
  let frame = 0;
  let gesture;
  let suppressClick = false;
  const active = () => buttons.find(button => button.hasAttribute('aria-current'));

  function draw(value) {
    position = value;
    if (!reduced.matches || !gesture) dock.style.setProperty('--dock-thumb-x', value + 'px');
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function settle(target, initialVelocity = velocity, momentum = false) {
    stop();
    velocity = initialVelocity;
    if (reduced.matches || (Math.abs(target - position) < .5 && Math.abs(velocity) < 8)) {
      draw(target);
      velocity = 0;
      return;
    }

    const frequency = 2 * Math.PI / .30;
    const damping = momentum ? .84 : 1;
    let previous = performance.now();
    function step(now) {
      let remaining = clamp((now - previous) / 1000, 0, .05);
      let next = position;
      // Limit the physics step so a dropped frame never destabilizes the spring.
      while (remaining > 0) {
        const dt = Math.min(remaining, 1 / 120);
        velocity += ((target - next) * frequency ** 2 - 2 * damping * frequency * velocity) * dt;
        next += velocity * dt;
        remaining -= dt;
      }
      previous = now;
      if (reduced.matches || (Math.abs(target - next) < .5 && Math.abs(velocity) < 8)) {
        draw(target);
        velocity = 0;
        frame = 0;
        return;
      }
      draw(next);
      frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
  }

  function endCapture() {
    if (!gesture) return;
    const {id} = gesture;
    gesture = undefined;
    dock.removeAttribute('data-dock-dragging');
    if (dock.hasPointerCapture(id)) dock.releasePointerCapture(id);
  }

  function sync() {
    const current = active();
    if (!current || dock.hidden) {
      stop();
      endCapture();
      dock.removeAttribute('data-dock-ready');
      velocity = 0;
      return;
    }
    if (!dock.hasAttribute('data-dock-ready')) {
      draw(current.offsetLeft);
      dock.dataset.dockReady = '';
      return;
    }
    settle(current.offsetLeft, velocity, Math.abs(velocity) > 150);
  }

  new ResizeObserver(() => {
    const current = active();
    if (!current || dock.hidden) return;
    endCapture();
    stop();
    velocity = 0;
    draw(current.offsetLeft);
  }).observe(dock);

  dock.addEventListener('pointerdown', event => {
    const current = active();
    if (!current || !event.isPrimary || event.button !== 0 || gesture) return;
    suppressClick = false;
    const x = event.clientX - dock.getBoundingClientRect().left;
    if (x < position || x > position + current.offsetWidth) return;
    stop();
    velocity = 0;
    gesture = {id: event.pointerId, x: event.clientX, y: event.clientY, start: position,
      dragging: false, samples: [{time: event.timeStamp, position}]};
  });

  function track(event) {
    if (gesture?.id !== event.pointerId) return;
    const delta = event.clientX - gesture.x;
    if (!gesture.dragging) {
      const vertical = Math.abs(event.clientY - gesture.y);
      if (Math.max(vertical, Math.abs(delta)) < 8) return;
      if (vertical > Math.abs(delta)) {
        endCapture();
        sync();
        return;
      }
      gesture.dragging = true;
      suppressClick = true;
      dock.dataset.dockDragging = '';
      dock.setPointerCapture(event.pointerId);
    }

    const offsets = buttons.map(button => button.offsetLeft);
    const low = Math.min(...offsets);
    const high = Math.max(...offsets);
    const raw = gesture.start + delta;
    draw(raw < low ? low - resist(low - raw, 18) : raw > high ? high + resist(raw - high, 18) : raw);
    gesture.samples.push({time: event.timeStamp, position});
    gesture.samples = gesture.samples.filter(sample => event.timeStamp - sample.time <= 100);
  }

  dock.addEventListener('pointermove', track);
  dock.addEventListener('pointerleave', event => {
    if (gesture?.id === event.pointerId && !gesture.dragging) {
      endCapture();
      sync();
    }
  });

  dock.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    if (!gesture.dragging) {
      endCapture();
      sync();
      return;
    }
    track(event);
    const [first] = gesture.samples;
    const elapsed = (event.timeStamp - first.time) / 1000;
    const speed = elapsed > .008 ? clamp((position - first.position) / elapsed, -1600, 1600) : 0;
    const projected = position + speed * .099;
    const target = buttons.reduce((nearest, button) => Math.abs(button.offsetLeft - projected) <
      Math.abs(nearest.offsetLeft - projected) ? button : nearest);
    endCapture();
    // Route through the existing tap action; it owns navigation and accessible state.
    velocity = speed;
    if (target !== active()) target.click();
    else settle(target.offsetLeft, speed, Math.abs(speed) > 150);
  });

  function cancel(event) {
    if (gesture?.id !== event.pointerId) return;
    endCapture();
    sync();
  }

  dock.addEventListener('pointercancel', cancel);
  dock.addEventListener('lostpointercapture', event => {
    if (event.target === dock) cancel(event);
  });
  dock.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, {capture: true});

  sync();
  return sync;
}
