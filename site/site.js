(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const shots = JSON.parse($('#shots')?.textContent || '[]');
  const source = n => 'screens/' + shots[n - 1][2] + '.png';

  function disclosure(button) {
    const target = document.getElementById(button.getAttribute('aria-controls'));
    function expand(open) {
      button.setAttribute('aria-expanded', String(open));
      target.classList.toggle('opened', open);
    }
    button.onclick = () => expand(!target.classList.contains('opened'));
    document.addEventListener('click', event => {
      if (!button.contains(event.target) && !target.contains(event.target)) expand(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && target.classList.contains('opened')) {
        expand(false);
        button.focus();
      }
    });
  }
  all('button[aria-controls]').forEach(disclosure);

  const demos = all('[data-demo]');
  for (const button of demos) {
    button.onclick = () => {
      const n = Number(button.dataset.demo);
      for (const item of demos) item.setAttribute('aria-pressed', String(item === button));
      const frame = $('.screen');
      frame.href = 'gallery.html#' + n;
      const image = frame.querySelector('img');
      image.src = source(n);
      image.alt = shots[n - 1][1];
      $('.demo-note p').textContent = shots[n - 1][3];
    };
  }

  if ($('#picture')) {
    const index = all('[data-shot]');
    const box = $('figure');
    const img = $('#picture');
    const zoom = $('#zoom');
    const side = $('.side');
    let current;
    function revealActive() {
      const link = index[current - 1];
      const rect = link.getBoundingClientRect();
      const bounds = side.getBoundingClientRect();
      if (side.scrollWidth > side.clientWidth) {
        side.scrollLeft += rect.left - bounds.left - (side.clientWidth - rect.width) / 2;
      } else if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
        side.scrollTop += rect.top - bounds.top - (side.clientHeight - rect.height) / 2;
      }
    }
    function enlarge(full) {
      box.classList.toggle('full', full);
      zoom.textContent = full ? 'Fit window' : 'Original size';
      zoom.setAttribute('aria-pressed', String(full));
      box.scrollTo(0, 0);
    }
    function show() {
      const id = Number(location.hash.slice(1));
      current = Number.isInteger(id) && id >= 1 && id <= shots.length ? id : 1;
      const [group, title, image, note, doc] = shots[current - 1];
      enlarge(false);
      img.onload = () => {
        img.classList.toggle('landscape', img.naturalWidth > img.naturalHeight);
        revealActive();
      };
      img.src = source(current);
      img.alt = title + ' · ' + note;
      $('.viewer h1').textContent = title;
      document.title = title + ' · Wenyuan Pavilion Gallery';
      $('#note').textContent = note;
      const origin = image === 'conversation' || image.startsWith('mac-') ? 'DSH Web · simulated macOS layout'
        : current <= 4 || current >= 22 ? 'DSH measured · controlled model' : 'UI demo · fictional data';
      $('#source').textContent = group + '  /  ' + origin;
      $('#manual').href = doc + '.html';
      $('#count').textContent = current + ' / ' + shots.length;
      index.forEach((link, i) => {
        if (i + 1 === current) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
      revealActive();
    }
    const move = step => { location.hash = (current - 1 + step + shots.length) % shots.length + 1; };
    $('#prev').onclick = () => move(-1);
    $('#next').onclick = () => move(1);
    zoom.onclick = img.onclick = () => {
      enlarge(!box.classList.contains('full'));
      revealActive();
    };
    window.addEventListener('hashchange', show);
    window.addEventListener('pageshow', revealActive);
    window.addEventListener('resize', revealActive);
    window.addEventListener('keydown', e => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        enlarge(false);
        revealActive();
      }
      if (box.classList.contains('full')) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        move(e.key === 'ArrowRight' ? 1 : -1);
      }
    });
    show();
  }

  if ($('#filter')) {
    const menu = $('#contents');
    const filter = $('#filter');
    const links = all('#contents a');
    filter.oninput = () => {
      const term = filter.value.trim().toLowerCase();
      for (const link of links) link.hidden = !link.textContent.toLowerCase().includes(term);
      for (const heading of all('#contents h2')) heading.hidden = !!term;
      $('#no-result').hidden = links.some(link => !link.hidden);
    };
    filter.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) links.find(link => !link.hidden)?.click();
    };
    menu.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
    for (const pre of all('article pre')) {
      const wrapper = document.createElement('div');
      wrapper.className = 'snippet';
      const copy = document.createElement('button');
      copy.textContent = 'Copy';
      copy.type = 'button';
      copy.setAttribute('aria-live', 'polite');
      pre.replaceWith(wrapper);
      wrapper.append(pre, copy);
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(pre.textContent.trimEnd());
          copy.textContent = 'Copied';
        } catch {
          window.getSelection().selectAllChildren(pre);
          copy.textContent = 'Select and copy manually';
        }
        setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
      };
    }
    const headings = all('article h2');
    const anchors = all('.toc a');
    function active() {
      const here = Math.max(0, headings.filter(el => el.getBoundingClientRect().top < 140).length - 1);
      anchors.forEach((el, i) => el.classList.toggle('active', here === i));
    }
    addEventListener('scroll', active, {passive: true});
    active();
  }
})();
