import AddRounded from '~icons/material-symbols/add-rounded'
import BoltRounded from '~icons/material-symbols/bolt-rounded'
import CloudUploadRounded from '~icons/material-symbols/cloud-upload-rounded'
import ContentCopyRounded from '~icons/material-symbols/content-copy-rounded'
import DeleteRounded from '~icons/material-symbols/delete-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import EditRounded from '~icons/material-symbols/edit-rounded'
import FilterListRounded from '~icons/material-symbols/filter-list-rounded'
import PlayArrowRounded from '~icons/material-symbols/play-arrow-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import SaveRounded from '~icons/material-symbols/save-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import ShareRounded from '~icons/material-symbols/share-rounded'
import SortRounded from '~icons/material-symbols/sort-rounded'
import StarRounded from '~icons/material-symbols/star-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { useState } from 'react'
import {
  ActionSwapText,
  Button,
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
  FabMenu,
  FabMenuContent,
  FabMenuItem,
  FabMenuTrigger,
  FloatingToolbar,
  FloatingToolbarButton,
  FloatingToolbarContainer,
  FloatingToolbarSeparator,
  GlassControlGroup,
  Ripple,
  SegmentedButton,
  SegmentedButtonItem,
  SplitButton,
  SplitButtonAction,
  SplitButtonMenuContent,
  SplitButtonMenuItem,
  SplitButtonMenuTrigger,
  StandardButtonGroup,
  StandardButtonGroupItem,
  Switch,
  useRipple,
  type ButtonProps,
  type FloatingToolbarOrientation,
  type FloatingToolbarSurface,
  type FloatingToolbarVariant,
  type SplitButtonVariant,
} from '@nyanpasu/ui'
import { PageHeader, SpecimenCard } from '../../studio/stage'

const BUTTON_VARIANTS: readonly NonNullable<ButtonProps['variant']>[] = [
  'flat',
  'tonal',
  'fab',
  'raised',
  'stroked',
  'basic',
  'glass',
]

const BUTTON_SIZES: readonly NonNullable<ButtonProps['size']>[] = [
  'xs',
  'sm',
  'md',
  'lg',
  'xl',
]

const SPLIT_BUTTON_VARIANTS: readonly SplitButtonVariant[] = [
  'flat',
  'tonal',
  'stroked',
  'raised',
]

export function ActionsPage() {
  const [loading, setLoading] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [buttonShape, setButtonShape] = useState<'round' | 'square'>('round')
  const [toggleSelected, setToggleSelected] = useState(false)
  const [connectedSingle, setConnectedSingle] = useState('rule')
  const [connectedMulti, setConnectedMulti] = useState<string[]>(['tcp', 'tls'])
  const [standardActive, setStandardActive] = useState(true)
  const [splitStatus, setSplitStatus] = useState('Ready')
  const [toolbarVariant, setToolbarVariant] =
    useState<FloatingToolbarVariant>('standard')
  const [toolbarSurface, setToolbarSurface] =
    useState<FloatingToolbarSurface>('solid')
  const [toolbarOrientation, setToolbarOrientation] =
    useState<FloatingToolbarOrientation>('horizontal')
  const [toolbarFilterOn, setToolbarFilterOn] = useState(true)
  const [segmentedValue, setSegmentedValue] = useState('rule')
  const [tabsValue, setTabsValue] = useState('daily')
  const [swapState, setSwapState] = useState<'Apply Changes' | 'Saved!'>(
    'Apply Changes',
  )
  const ripple = useRipple()
  const handleRippleClick = ripple.onClick
  const handleRipplePointerDown = ripple.onPointerDown
  const handleRippleClear = ripple.onClear

  return (
    <div className="flex flex-col gap-6" data-slot="gallery-actions-page">
      <PageHeader
        eyebrow="Components · Actions"
        title="Actions, Buttons & Floating Controls"
        description="Hierarchy-driven M3E 2025 controls from high-emphasis flat/tonal/FAB actions and morphing button sizes to Connected & Standard Button Groups, SplitButton, FloatingToolbar, and glass docks."
        badges={[
          'Button',
          'ConnectedButtonGroup',
          'StandardButtonGroup',
          'SplitButton',
          'FloatingToolbar',
          'FabMenu',
          'SegmentedButton',
          'GlassControlGroup',
          'ActionSwapText',
          'Ripple',
        ]}
      />

      <SpecimenCard
        title="Button Variants & State Matrix"
        description="Includes M3E 2025 tonal emphasis alongside flat, fab, raised, stroked, basic, and glass. Press any button to see M3E corner-radius shape morphing."
        slots={['button', 'button-content', 'button-loading']}
        controls={
          <div className="flex flex-wrap items-center gap-6 text-xs font-medium">
            <label className="flex items-center gap-2">
              <Switch checked={loading} onCheckedChange={setLoading} />
              <span>Loading</span>
            </label>
            <label className="flex items-center gap-2">
              <Switch checked={disabled} onCheckedChange={setDisabled} />
              <span>Disabled</span>
            </label>
          </div>
        }
        code={`<Button variant="flat" loading={loading} disabled={disabled}>
  <SaveRounded className="size-4" />
  <span>Save Profile</span>
</Button>
<Button variant="tonal" size="md" shape="square">
  Tonal Action
</Button>
<Button variant="fab" icon aria-label="Add">
  <AddRounded className="size-6" />
</Button>`}
      >
        <div className="flex flex-col gap-4">
          {BUTTON_VARIANTS.map((variant) => (
            <div
              key={variant}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <span className="text-on-surface-variant w-20 font-mono text-xs">
                {variant}
              </span>

              <div className="flex flex-1 flex-wrap items-center gap-3">
                <Button variant={variant} loading={loading} disabled={disabled}>
                  Label
                </Button>

                <Button variant={variant} loading={loading} disabled={disabled}>
                  <SaveRounded className="size-4" />
                  <span>With Icon</span>
                </Button>

                <Button
                  variant={variant}
                  icon
                  loading={loading}
                  disabled={disabled}
                  aria-label={`${variant} icon action`}
                >
                  <AddRounded className="size-5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="M3E Button Size Tiers, Shapes & Toggle Morphing"
        description="5 size tiers (XS 32px, S 40px, M 56px, L 96px, XL 136px), round vs square resting geometry, pressed corner morphing, and round <-> square toggle shape swapping."
        controls={
          <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
            <ConnectedButtonGroup
              type="single"
              size="xs"
              value={buttonShape}
              onValueChange={(next) => {
                if (next === 'round' || next === 'square') {
                  setButtonShape(next)
                }
              }}
            >
              <ConnectedButtonGroupItem value="round">
                Round
              </ConnectedButtonGroupItem>
              <ConnectedButtonGroupItem value="square">
                Square
              </ConnectedButtonGroupItem>
            </ConnectedButtonGroup>

            <Button
              variant={toggleSelected ? 'flat' : 'tonal'}
              size="xs"
              shape={buttonShape}
              selected={toggleSelected}
              onClick={() => setToggleSelected((prev) => !prev)}
            >
              <StarRounded className="size-4" />
              <span>
                {toggleSelected ? 'Starred (Swapped)' : 'Star Toggle'}
              </span>
            </Button>
          </div>
        }
        code={`<Button variant="tonal" size="md" shape="square">Medium</Button>
<Button variant="flat" selected={starred} onClick={() => setStarred(!starred)}>
  Starred
</Button>`}
      >
        <div className="flex flex-wrap items-end gap-4">
          {BUTTON_SIZES.map((size) => (
            <div key={size} className="flex flex-col items-start gap-2">
              <span className="text-on-surface-variant font-mono text-xs">
                size=&quot;{size}&quot;
              </span>
              <div className="flex items-center gap-2">
                <Button variant="tonal" size={size} shape={buttonShape}>
                  {size.toUpperCase()}
                </Button>
                <Button
                  variant="flat"
                  size={size}
                  shape={buttonShape}
                  icon
                  aria-label={`${size} icon button`}
                >
                  <PlayArrowRounded className="size-5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </SpecimenCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="ConnectedButtonGroup (M3E 2025)"
          description="Replaces legacy segmented buttons with 2px gaps, asymmetric inner/outer corners, pill selection morphing without shifting neighbor widths, and arrow-key navigation."
          slots={['connected-button-group', 'connected-button-group-item']}
          code={`<ConnectedButtonGroup type="single" value={mode} onValueChange={setMode}>
  <ConnectedButtonGroupItem value="rule">Rule</ConnectedButtonGroupItem>
  <ConnectedButtonGroupItem value="global">Global</ConnectedButtonGroupItem>
  <ConnectedButtonGroupItem value="direct">Direct</ConnectedButtonGroupItem>
</ConnectedButtonGroup>`}
        >
          <div className="flex flex-col gap-5">
            <div className="flex flex-col items-start gap-2">
              <span className="text-on-surface-variant text-xs font-medium">
                Single Select (Round · Secondary)
              </span>
              <ConnectedButtonGroup
                type="single"
                value={connectedSingle}
                onValueChange={(next) => {
                  if (next) setConnectedSingle(next)
                }}
              >
                <ConnectedButtonGroupItem value="rule">
                  Rule
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="global">
                  Global
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="direct">
                  Direct
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>
            </div>

            <div className="flex flex-col items-start gap-2">
              <span className="text-on-surface-variant text-xs font-medium">
                Multi-Select (Square · Primary · XS)
              </span>
              <ConnectedButtonGroup
                type="multiple"
                size="xs"
                shape="square"
                color="primary"
                value={connectedMulti}
                onValueChange={setConnectedMulti}
              >
                <ConnectedButtonGroupItem value="tcp">
                  TCP
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="udp">
                  UDP
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="tls">
                  TLS
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="quic" disabled>
                  QUIC
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>
            </div>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="StandardButtonGroup (Hero Multi-Action)"
          description="Press and hold any button to watch it briefly expand while adjacent siblings yield and compress using M3E expressive fastSpatial spring physics."
          slots={['standard-button-group', 'standard-button-group-item']}
          code={`<StandardButtonGroup size="sm" variant="tonal">
  <StandardButtonGroupItem variant="flat">Run</StandardButtonGroupItem>
  <StandardButtonGroupItem selected={active} onClick={toggle}>Pin</StandardButtonGroupItem>
  <StandardButtonGroupItem>Share</StandardButtonGroupItem>
</StandardButtonGroup>`}
        >
          <div className="flex flex-col items-start gap-5">
            <StandardButtonGroup size="sm" variant="tonal">
              <StandardButtonGroupItem variant="flat">
                <PlayArrowRounded className="size-4" />
                <span>Start Core</span>
              </StandardButtonGroupItem>
              <StandardButtonGroupItem
                selected={standardActive}
                onClick={() => setStandardActive((prev) => !prev)}
              >
                <BoltRounded className="size-4" />
                <span>{standardActive ? 'TUN On' : 'TUN Off'}</span>
              </StandardButtonGroupItem>
              <StandardButtonGroupItem>
                <RefreshRounded className="size-4" />
                <span>Reload</span>
              </StandardButtonGroupItem>
            </StandardButtonGroup>

            <StandardButtonGroup size="md" variant="tonal">
              <StandardButtonGroupItem icon aria-label="Edit">
                <EditRounded className="size-5" />
              </StandardButtonGroupItem>
              <StandardButtonGroupItem icon aria-label="Share">
                <ShareRounded className="size-5" />
              </StandardButtonGroupItem>
              <StandardButtonGroupItem icon aria-label="Delete">
                <DeleteRounded className="size-5" />
              </StandardButtonGroupItem>
            </StandardButtonGroup>
          </div>
        </SpecimenCard>
      </div>

      <SpecimenCard
        title="SplitButton"
        description="Pairs a primary leading action with a trailing menu trigger separated by a 2px gap. Opening the menu rotates the chevron 180deg and morphs the trailing segment to a full circle."
        slots={[
          'split-button',
          'split-button-action',
          'split-button-menu-trigger',
          'split-button-menu-content',
          'split-button-menu-item',
        ]}
        controls={
          <span className="text-on-surface-variant font-mono text-xs">
            Last action: {splitStatus}
          </span>
        }
        code={`<SplitButton variant="flat" size="sm">
  <SplitButtonAction onClick={onSave}>
    <SaveRounded className="size-4" />
    <span>Save</span>
  </SplitButtonAction>
  <SplitButtonMenuTrigger aria-label="More save options" />
  <SplitButtonMenuContent>
    <SplitButtonMenuItem onSelect={onSaveAs}>Save as copy</SplitButtonMenuItem>
    <SplitButtonMenuItem onSelect={onExport}>Export YAML</SplitButtonMenuItem>
  </SplitButtonMenuContent>
</SplitButton>`}
      >
        <div className="flex flex-wrap items-center gap-4">
          {SPLIT_BUTTON_VARIANTS.map((variant) => (
            <SplitButton key={variant} variant={variant} size="sm">
              <SplitButtonAction
                onClick={() => setSplitStatus(`${variant}: primary`)}
              >
                <SaveRounded className="size-4" />
                <span className="capitalize">{variant}</span>
              </SplitButtonAction>
              <SplitButtonMenuTrigger aria-label={`More ${variant} actions`} />
              <SplitButtonMenuContent>
                <SplitButtonMenuItem
                  onSelect={() => setSplitStatus(`${variant}: save copy`)}
                >
                  <ContentCopyRounded className="size-4" />
                  <span>Save as Copy</span>
                </SplitButtonMenuItem>
                <SplitButtonMenuItem
                  onSelect={() => setSplitStatus(`${variant}: export`)}
                >
                  <DownloadRounded className="size-4" />
                  <span>Export YAML</span>
                </SplitButtonMenuItem>
              </SplitButtonMenuContent>
            </SplitButton>
          ))}

          <SplitButton variant="tonal" size="xs">
            <SplitButtonAction onClick={() => setSplitStatus('xs: quick run')}>
              XS Quick
            </SplitButtonAction>
            <SplitButtonMenuTrigger aria-label="More XS options" />
            <SplitButtonMenuContent>
              <SplitButtonMenuItem
                onSelect={() => setSplitStatus('xs: benchmark')}
              >
                Run Benchmark
              </SplitButtonMenuItem>
            </SplitButtonMenuContent>
          </SplitButton>

          <SplitButton variant="flat" size="md">
            <SplitButtonAction onClick={() => setSplitStatus('md: deploy')}>
              <CloudUploadRounded className="size-5" />
              <span>MD Deploy</span>
            </SplitButtonAction>
            <SplitButtonMenuTrigger aria-label="More deploy options" />
            <SplitButtonMenuContent>
              <SplitButtonMenuItem
                onSelect={() => setSplitStatus('md: dry-run')}
              >
                Dry Run Only
              </SplitButtonMenuItem>
            </SplitButtonMenuContent>
          </SplitButton>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="FloatingToolbar & Adjacent FAB"
        description="M3E pill-shaped contextual toolbar supporting standard or vibrant color roles, solid or Android 17 frosted glass surfaces, horizontal or vertical orientation, and pairing with an adjacent FAB."
        slots={[
          'floating-toolbar-container',
          'floating-toolbar',
          'floating-toolbar-button',
          'floating-toolbar-separator',
        ]}
        defaultSurface="glass"
        controls={
          <div className="flex flex-wrap items-center gap-3">
            <ConnectedButtonGroup
              type="single"
              size="xs"
              value={toolbarVariant}
              onValueChange={(next) => {
                if (next === 'standard' || next === 'vibrant') {
                  setToolbarVariant(next)
                }
              }}
            >
              <ConnectedButtonGroupItem value="standard">
                Standard
              </ConnectedButtonGroupItem>
              <ConnectedButtonGroupItem value="vibrant">
                Vibrant
              </ConnectedButtonGroupItem>
            </ConnectedButtonGroup>

            <ConnectedButtonGroup
              type="single"
              size="xs"
              value={toolbarSurface}
              onValueChange={(next) => {
                if (next === 'solid' || next === 'glass') {
                  setToolbarSurface(next)
                }
              }}
            >
              <ConnectedButtonGroupItem value="solid">
                Solid
              </ConnectedButtonGroupItem>
              <ConnectedButtonGroupItem value="glass">
                Glass
              </ConnectedButtonGroupItem>
            </ConnectedButtonGroup>

            <ConnectedButtonGroup
              type="single"
              size="xs"
              value={toolbarOrientation}
              onValueChange={(next) => {
                if (next === 'horizontal' || next === 'vertical') {
                  setToolbarOrientation(next)
                }
              }}
            >
              <ConnectedButtonGroupItem value="horizontal">
                Horizontal
              </ConnectedButtonGroupItem>
              <ConnectedButtonGroupItem value="vertical">
                Vertical
              </ConnectedButtonGroupItem>
            </ConnectedButtonGroup>
          </div>
        }
        code={`<FloatingToolbarContainer>
  <FloatingToolbar aria-label="Proxy tools" variant="vibrant" surface="glass">
    <FloatingToolbarButton icon aria-label="Search"><SearchRounded /></FloatingToolbarButton>
    <FloatingToolbarButton icon active={filterOn} onClick={toggle} aria-label="Filter">
      <FilterListRounded />
    </FloatingToolbarButton>
    <FloatingToolbarSeparator />
    <FloatingToolbarButton icon aria-label="Sort"><SortRounded /></FloatingToolbarButton>
  </FloatingToolbar>
  <Button variant="fab" icon aria-label="Add proxy"><AddRounded /></Button>
</FloatingToolbarContainer>`}
      >
        <div className="flex min-h-36 items-center justify-center p-4">
          <FloatingToolbarContainer orientation={toolbarOrientation}>
            <FloatingToolbar
              aria-label="Proxy page tools"
              variant={toolbarVariant}
              surface={toolbarSurface}
              orientation={toolbarOrientation}
            >
              <FloatingToolbarButton icon aria-label="Search proxies">
                <SearchRounded className="size-5" />
              </FloatingToolbarButton>
              <FloatingToolbarButton
                icon
                active={toolbarFilterOn}
                onClick={() => setToolbarFilterOn((prev) => !prev)}
                aria-label="Filter available"
              >
                <FilterListRounded className="size-5" />
              </FloatingToolbarButton>
              <FloatingToolbarSeparator />
              <FloatingToolbarButton icon aria-label="Sort nodes">
                <SortRounded className="size-5" />
              </FloatingToolbarButton>
              <FloatingToolbarButton icon aria-label="Tune settings">
                <TuneRounded className="size-5" />
              </FloatingToolbarButton>
            </FloatingToolbar>

            <Button variant="fab" icon aria-label="Add node">
              <AddRounded className="size-6" />
            </Button>
          </FloatingToolbarContainer>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="SegmentedButton (Legacy Compatibility)"
        description="Retained for existing call sites: supports filled (bordered connected pills), tabs (sliding indicator), and glass (floating dock) variants."
        slots={['segmented-button-slider-pill']}
        code={`<SegmentedButton variant="filled" value={value} onValueChange={setValue}>
  <SegmentedButtonItem value="rule">Rule</SegmentedButtonItem>
  <SegmentedButtonItem value="global">Global</SegmentedButtonItem>
  <SegmentedButtonItem value="direct">Direct</SegmentedButtonItem>
</SegmentedButton>`}
      >
        <div className="flex flex-col gap-5">
          <div className="max-w-md">
            <div className="text-on-surface-variant mb-2 text-xs font-medium">
              Filled Connected Group
            </div>
            <SegmentedButton
              variant="filled"
              value={segmentedValue}
              onValueChange={(next) => {
                if (next) setSegmentedValue(next)
              }}
            >
              <SegmentedButtonItem value="rule">Rule</SegmentedButtonItem>
              <SegmentedButtonItem value="global">Global</SegmentedButtonItem>
              <SegmentedButtonItem value="direct">Direct</SegmentedButtonItem>
            </SegmentedButton>
          </div>

          <div className="max-w-md">
            <div className="text-on-surface-variant mb-2 text-xs font-medium">
              Tabs Sliding Indicator
            </div>
            <SegmentedButton
              variant="tabs"
              size="sm"
              value={tabsValue}
              onValueChange={(next) => {
                if (next) setTabsValue(next)
              }}
            >
              <SegmentedButtonItem value="hourly">1h</SegmentedButtonItem>
              <SegmentedButtonItem value="daily">24h</SegmentedButtonItem>
              <SegmentedButtonItem value="weekly">7d</SegmentedButtonItem>
            </SegmentedButton>
          </div>
        </div>
      </SpecimenCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="FabMenu"
          description="Material 3 FAB that expands into a staggered stack of pill actions and morphs its trigger into a round close button."
          code={`<FabMenu>
  <FabMenuTrigger icon={<AddRounded className="size-6" />} aria-label="Actions" />
  <FabMenuContent>
    <FabMenuItem icon={<CloudUploadRounded />}>Import URL</FabMenuItem>
    <FabMenuItem icon={<EditRounded />}>New Local Profile</FabMenuItem>
  </FabMenuContent>
</FabMenu>`}
        >
          <div className="flex min-h-36 items-end justify-end p-2">
            <FabMenu>
              <FabMenuTrigger
                icon={<AddRounded className="size-6" />}
                aria-label="Open FAB menu"
              />
              <FabMenuContent>
                <FabMenuItem icon={<CloudUploadRounded className="size-5" />}>
                  Import Remote URL
                </FabMenuItem>
                <FabMenuItem icon={<EditRounded className="size-5" />}>
                  Create Local Profile
                </FabMenuItem>
                <FabMenuItem icon={<DownloadRounded className="size-5" />}>
                  Restore Backup
                </FabMenuItem>
              </FabMenuContent>
            </FabMenu>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="ActionSwapText, GlassControlGroup & Ripple"
          description="Animated button copy transitions, grouped floating controls, and standalone ink ripples."
          slots={['glass-control-group']}
          defaultSurface="glass"
        >
          <div className="flex flex-col items-start gap-5">
            <Button
              variant="flat"
              onClick={() =>
                setSwapState((current) =>
                  current === 'Apply Changes' ? 'Saved!' : 'Apply Changes',
                )
              }
            >
              <ActionSwapText value={swapState} />
            </Button>

            <GlassControlGroup>
              <Button variant="glass" className="gap-1.5">
                <BoltRounded className="size-4" />
                <span>Test Latency</span>
              </Button>
              <Button variant="glass" icon aria-label="Refresh">
                <RefreshRounded className="size-4" />
              </Button>
              <Button variant="glass" icon aria-label="Share">
                <ShareRounded className="size-4" />
              </Button>
            </GlassControlGroup>

            <button
              type="button"
              onClick={handleRippleClick}
              onPointerDown={handleRipplePointerDown}
              className="bg-primary-container text-on-primary-container rounded-large relative overflow-hidden px-5 py-3 text-sm font-medium"
            >
              <span>Press and hold for standalone Ripple</span>
              <Ripple ripples={ripple.ripples} onClear={handleRippleClear} />
            </button>
          </div>
        </SpecimenCard>
      </div>
    </div>
  )
}
