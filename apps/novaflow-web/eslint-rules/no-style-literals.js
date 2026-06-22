/**
 * ESLint rule: ban raw hex colors (and flag fixed-pixel layout literals) in component `style` props
 * (SC-003). Components must read color/spacing values from named design tokens (`t.*` /
 * `var(--nf-…)`), never literals. The token bridge (`apps/web/src/theme.ts`) and the `ui/` primitives
 * are the single place style values live.
 *
 * What it flags inside a JSX `style={{ … }}` object (or an object passed where a style is built):
 *  - any string literal containing a `#rgb` / `#rrggbb` hex color  → error (always fixable by a token)
 *  - a numeric value on a layout property (width/height/min/max) → warning (prefer a token/fluid unit)
 *
 * Flat-config rule module (no schema deps).
 */

const HEX = /#[0-9a-fA-F]{3,8}\b/;
const LAYOUT_PX_PROPS = new Set([
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
]);

/** True if this ObjectExpression is the value of a JSX `style` attribute. */
function isStyleObject(node) {
  let p = node.parent;
  // style={{...}}  → JSXExpressionContainer → JSXAttribute(name=style)
  if (p && p.type === 'JSXExpressionContainer') {
    const attr = p.parent;
    return attr && attr.type === 'JSXAttribute' && attr.name && attr.name.name === 'style';
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: { description: 'Ban raw hex colors and fixed-pixel layout literals in component style props' },
    schema: [
      {
        type: 'object',
        properties: {
          // When true, only hex colors are reported (fixed-pixel layout literals are not flagged).
          hexOnly: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      hex: 'Raw hex color "{{value}}" in a style prop — use a design token (t.* / var(--nf-…)) instead.',
      px: 'Fixed-pixel layout literal {{value}} for "{{prop}}" — prefer a spacing token or a fluid unit.',
    },
  },
  create(context) {
    const hexOnly = context.options[0]?.hexOnly === true;

    function checkObject(obj) {
      for (const prop of obj.properties) {
        if (prop.type !== 'Property' || prop.computed) continue;
        const key = prop.key.name ?? prop.key.value;
        const val = prop.value;
        if (val.type === 'Literal' && typeof val.value === 'string' && HEX.test(val.value)) {
          context.report({ node: val, messageId: 'hex', data: { value: val.value } });
        }
        if (
          !hexOnly &&
          val.type === 'Literal' &&
          typeof val.value === 'number' &&
          val.value !== 0 &&
          LAYOUT_PX_PROPS.has(key)
        ) {
          context.report({ node: val, messageId: 'px', data: { value: String(val.value), prop: key } });
        }
        // Template literals with an embedded hex.
        if (val.type === 'TemplateLiteral') {
          for (const q of val.quasis) {
            if (HEX.test(q.value.raw)) {
              context.report({ node: val, messageId: 'hex', data: { value: q.value.raw.trim() } });
              break;
            }
          }
        }
      }
    }

    return {
      ObjectExpression(node) {
        if (isStyleObject(node)) checkObject(node);
      },
    };
  },
};
