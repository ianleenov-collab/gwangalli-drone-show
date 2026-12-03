function el(tag, props, children) {
  const node = document.createElement(tag);
  if (props) {
    for (const key of Object.keys(props)) {
      if (key === 'text') node.textContent = props[key];
      else node.setAttribute(key, props[key]);
    }
  }
  if (children) {
    for (const child of children) {
      if (child) node.appendChild(child);
    }
  }
  return node;
}

function block(tag, className, children) {
  const node = el(tag, { class: 'landing__block ' + className }, children);
  node.setAttribute('data-reveal', '');
  return node;
}

export function mountLanding(container, copy) {
  container.classList.add('landing');
  container.textContent = '';

  const inner = el('div', { class: 'landing__inner' });

  // 프로그램 표
  const pg = copy.program;
  const table = el('table', { class: 'landing__table landing__table--program' }, [
    el('caption', { class: 'landing__sr', text: pg.title }),
    el('thead', null, [
      el('tr', null, pg.columns.map((c) => el('th', { scope: 'col', text: c }))),
    ]),
    el(
      'tbody',
      null,
      pg.rows.map((r) =>
        el('tr', null, [
          el('td', { class: 'landing__date', 'data-label': pg.columns[0], text: r[0] }),
          el('td', { class: 'landing__prog', 'data-label': pg.columns[1], text: r[1] }),
          el('td', { class: 'landing__time', 'data-label': pg.columns[2], text: r[2] }),
        ])
      )
    ),
  ]);
  inner.appendChild(
    el('div', { class: 'landing__section' }, [
      el('h2', { class: 'landing__title', text: pg.title }),
      block('div', 'landing__table-wrap', [table]),
      el('p', { class: 'landing__note', text: pg.note }),
    ])
  );

  // 관람 정보: 공연 표와 같은 모양의 표 (항목 / 내용)
  const infoTable = el('table', { class: 'landing__table landing__table--info' }, [
    el('caption', { class: 'landing__sr', text: copy.check.title }),
    el('thead', null, [
      el('tr', null, copy.check.columns.map((c) => el('th', { scope: 'col', text: c }))),
    ]),
    el(
      'tbody',
      null,
      copy.check.items.map((it) =>
        el('tr', null, [
          el('th', { scope: 'row', class: 'landing__term', text: it.term }),
          el('td', { text: it.desc }),
        ])
      )
    ),
  ]);
  const v = copy.visit;
  inner.appendChild(
    el('div', { class: 'landing__section' }, [
      el('h2', { class: 'landing__title', text: copy.check.title }),
      block('div', 'landing__table-wrap', [infoTable]),
      el('p', { class: 'landing__note', text: copy.check.note }),
      el('p', { class: 'landing__visit' }, [
          el('a', {
            class: 'landing__link',
            href: v.linkHref,
            target: '_blank',
            rel: 'noopener',
            text: v.linkText,
          }),
      ]),
    ])
  );

  // 푸터
  const footer = el('footer', { class: 'landing__footer' });
  const footerGroups = [copy.footer.slice(0, 2), copy.footer.slice(2, 3), copy.footer.slice(3)];
  for (const lines of footerGroups) {
    const column = el('div', { class: 'landing__footer-column' });
    for (const line of lines) {
      const items = Array.isArray(line) ? line : [line];
      column.appendChild(el('p', null, items.map((item) =>
        typeof item === 'string'
          ? document.createTextNode(item)
          : el('a', {
              class: 'landing__sublink',
              href: item.href,
              target: '_blank',
              rel: 'noopener',
              text: item.text,
            })
      )));
    }
    footer.appendChild(column);
  }
  inner.appendChild(footer);

  container.appendChild(inner);

  // 등장 효과
  const targets = Array.from(container.querySelectorAll('[data-reveal]'));
  const reduce =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || typeof IntersectionObserver === 'undefined') {
    targets.forEach((t) => t.classList.add('is-visible'));
    return;
  }
  container.classList.add('landing--motion');
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('is-visible');
          io.unobserve(e.target);
        }
      }
    },
    { rootMargin: '0px 0px -5% 0px', threshold: 0.05 }
  );
  targets.forEach((t) => io.observe(t));
}
