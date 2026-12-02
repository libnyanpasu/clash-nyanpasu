import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  CodeBlock,
  CodeBlockContent,
  CodeBlockHeader,
  InlineCode,
} from '@nyanpasu/ui/code-block'

test('CodeBlock and InlineCode render tonal slots and support clipboard copying', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue()
  const originalClipboard = navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  })

  try {
    const snippet = 'mixed-port: 7890\nmode: rule'
    const { container } = await render(
      <div>
        <InlineCode>127.0.0.1:9090</InlineCode>
        <CodeBlock>
          <CodeBlockHeader copyValue={snippet} copyLabel="Copy YAML">
            <span>config.yaml</span>
          </CodeBlockHeader>
          <CodeBlockContent>{snippet}</CodeBlockContent>
        </CodeBlock>
        <CodeBlock copyValue="direct-copy" copyLabel="Copy direct">
          <CodeBlockContent>direct-copy</CodeBlockContent>
        </CodeBlock>
      </div>,
    )

    const inlineCode = container.querySelector('[data-slot="inline-code"]')!
    expect(inlineCode).not.toBeNull()
    expect(inlineCode.textContent).toBe('127.0.0.1:9090')

    const blocks = container.querySelectorAll('[data-slot="code-block"]')
    expect(blocks).toHaveLength(2)
    expect(blocks[0].className).toContain('bg-surface-container-high')
    expect(blocks[0].className).toContain('rounded-large')
    expect(blocks[0].className).toContain('font-mono')
    expect(blocks[0].className).toContain('[&_.shiki]:bg-transparent!')
    expect(
      blocks[0].querySelector('[data-slot="code-block-header"]'),
    ).not.toBeNull()
    expect(
      blocks[0].querySelector('[data-slot="code-block-content"] code')
        ?.textContent,
    ).toBe(snippet)

    await userEvent.click(page.getByRole('button', { name: 'Copy YAML' }))
    expect(writeText).toHaveBeenCalledWith(snippet)

    await userEvent.click(page.getByRole('button', { name: 'Copy direct' }))
    expect(writeText).toHaveBeenLastCalledWith('direct-copy')
  } finally {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
  }
})

test('CodeBlock highlights code asynchronously with Shiki using the custom nyanpasu CSS variable theme', async () => {
  const { container } = await render(
    <CodeBlock language="yaml" code={'mixed-port: 7890\nmode: rule'} />,
  )

  await expect
    .poll(() =>
      container.querySelector(
        '[data-slot="code-block-content"][data-highlighted="true"] pre.shiki.nyanpasu',
      ),
    )
    .not.toBeNull()

  const html = container.querySelector('pre.shiki.nyanpasu')!.innerHTML
  expect(html).toContain('--syntax-')
  expect(
    container.querySelector('[data-slot="code-block-content"]')?.textContent,
  ).toBe('mixed-port: 7890\nmode: rule')
})
