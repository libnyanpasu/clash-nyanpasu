// Only for the checked-in artwork and Iconify collections used by the app
// and gallery. Leave JSX lowering to Vite and pass overrides (including
// React 19 refs) through to the root SVG.
export function svgComponent(svg: string) {
  const jsx = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<!\[CDATA\[([\s\S]*?)\]\]>/g,
      (_, css: string) => `{${JSON.stringify(css)}}`,
    )
    .replace(
      /\b(?:fill-rule|clip-path|stroke-width|stroke-linecap|stroke-linejoin|xmlns:xlink)(?==)/g,
      (name) =>
        name.replace(/[-:](\w)/g, (_, letter: string) => letter.toUpperCase()),
    )
    .replace(
      /<svg\b([^>]*)>/,
      '<svg$1 {...props}>{title && <title id={titleId}>{title}</title>}',
    )

  return `export default function Svg({ title, titleId, ...props }) { return (${jsx}) }`
}

export const iconCompiler = { extension: 'jsx', compiler: svgComponent }
