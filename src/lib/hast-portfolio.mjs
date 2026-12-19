// Plugin HAST para Sätteri (procesador Markdown de Astro 7), sin dependencias.
//
// 1. Envuelve cada <table> en una región desplazable y enfocable con teclado, para
//    que las tablas anchas no rompan el diseño a 375 px.
// 2. Añade rel="noopener noreferrer" a todo enlace externo, incluidos los que GFM
//    crea solo a partir de URLs escritas en el texto.

const SITE_HOST = 'johanrave-portfolio.pages.dev';

/** @param {unknown} href */
function isExternal(href) {
  if (typeof href !== 'string' || !/^https?:\/\//i.test(href)) return false;
  try {
    return new URL(href).host !== SITE_HOST;
  } catch {
    return true;
  }
}

/** Texto del encabezado más cercano antes de la tabla, para nombrar la región. */
function nearestHeading(node, ctx) {
  try {
    const parent = ctx.parent(node);
    const index = ctx.indexOf(node);
    if (!parent || index === undefined) return '';
    for (let i = index - 1; i >= 0; i--) {
      const sibling = parent.children[i];
      if (sibling?.type === 'element' && /^h[1-6]$/.test(sibling.tagName)) {
        return ctx.textContent(sibling).trim();
      }
    }
  } catch {
    // Sin acceso a hermanos: se usa la etiqueta genérica.
  }
  return '';
}

export const hastPortfolio = {
  name: 'hast-portfolio',
  element: [
    {
      filter: ['table'],
      visit(node, ctx) {
        const heading = nearestHeading(node, ctx);
        ctx.wrapNode(node, {
          type: 'element',
          tagName: 'div',
          properties: {
            className: ['tabla'],
            role: 'region',
            tabIndex: 0,
            ariaLabel: heading ? `Tabla: ${heading}` : 'Tabla',
          },
          children: [],
        });
      },
    },
    {
      filter: ['a'],
      visit(node, ctx) {
        if (isExternal(node.properties?.href)) {
          ctx.setProperty(node, 'rel', ['noopener', 'noreferrer']);
        }
      },
    },
  ],
};
