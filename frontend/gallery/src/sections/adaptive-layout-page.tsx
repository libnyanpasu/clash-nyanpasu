import { Button, Slider, Switch } from '@nyanpasu/ui'
import { PageHeader, SpecimenCard } from '../studio/stage'
import { AppWindow } from './adaptive-layout/app-window'
import {
  MAX_WIDTH,
  MIN_WIDTH,
  PRESETS,
  SpecimenContext,
  TIER_LABELS,
  useSpecimen,
  useSpecimenState,
} from './adaptive-layout/specimen-context'

function WindowControls() {
  const {
    presetId,
    width,
    height,
    tier,
    applyPreset,
    resize,
    showHinge,
    setShowHinge,
  } = useSpecimen()

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <div
        role="group"
        aria-label="Window presets"
        className="flex flex-wrap gap-2"
      >
        {PRESETS.map((preset) => (
          <Button
            key={preset.id}
            variant={preset.id === presetId ? 'tonal' : 'basic'}
            size="xs"
            aria-pressed={preset.id === presetId}
            onClick={() => applyPreset(preset)}
          >
            {preset.label} {preset.width}×{preset.height}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Slider
          aria-label="Window width"
          aria-valuetext={`${width} pixels`}
          className="max-w-md min-w-48 flex-1"
          min={MIN_WIDTH}
          max={MAX_WIDTH}
          value={width}
          onValueChange={resize}
        />

        <output
          data-slot="adaptive-layout-readout"
          className="text-on-surface font-mono text-xs tabular-nums"
        >
          {width}×{height} · {TIER_LABELS[tier]}
        </output>

        {presetId === 'foldable' && (
          <label className="text-on-surface flex cursor-pointer items-center gap-2 text-xs font-medium">
            <Switch checked={showHinge} onCheckedChange={setShowHinge} />
            Show hinge
          </label>
        )}
      </div>
    </div>
  )
}

const TIER_RULES = [
  [
    'Compact, below 600',
    'One pane. A list item pushes its detail as a subpage with a back button, and the bottom bar slides away.',
  ],
  [
    'Medium, 600–899',
    'List and detail side by side, each scrolling on its own. The bottom bar stays, capped at 440px and centered.',
  ],
  [
    'Expanded, 900 and up',
    'The top navbar replaces the bottom bar and the two-pane layout stays.',
  ],
] as const

export function AdaptiveLayoutPage() {
  const specimen = useSpecimenState()

  return (
    <div className="flex flex-col gap-6" data-slot="adaptive-layout-page">
      <PageHeader
        eyebrow="Patterns"
        title="Adaptive Layout"
        description="Three width tiers for the app window, so tablet portrait, unfolded foldables and medium desktop windows stop getting a stretched phone layout. The layout follows the simulated window's width, not the browser's."
        badges={['proposed', 'sample data']}
      />

      <SpecimenContext value={specimen}>
        <SpecimenCard
          title="Resizable App Window"
          description="Drag the width or pick a device. The bottom bar switches screens, lists open their details, and both survive a resize. A window wider than this card scrolls sideways."
          allowSurfaceSwitch={false}
          controls={<WindowControls />}
        >
          <div
            data-slot="adaptive-layout-stage"
            className="overflow-x-auto p-1"
          >
            <div className="mx-auto w-fit">
              <AppWindow />
            </div>
          </div>
        </SpecimenCard>
      </SpecimenContext>

      <SpecimenCard
        title="Width Tiers"
        description="The window width alone picks the tier."
        allowSurfaceSwitch={false}
      >
        <dl className="flex flex-col gap-3 text-sm">
          {TIER_RULES.map(([tier, rule]) => (
            <div key={tier}>
              <dt className="text-on-surface font-semibold">{tier}</dt>
              <dd className="text-on-surface-variant leading-6">{rule}</dd>
            </div>
          ))}
        </dl>
      </SpecimenCard>
    </div>
  )
}
