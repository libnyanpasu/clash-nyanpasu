import BoltRounded from '~icons/material-symbols/bolt-rounded'
import KeyRounded from '~icons/material-symbols/key-rounded'
import PublicRounded from '~icons/material-symbols/public-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import ScheduleRounded from '~icons/material-symbols/schedule-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import TagRounded from '~icons/material-symbols/tag-rounded'
import UploadFileRounded from '~icons/material-symbols/upload-file-rounded'
import { useMemo, useState } from 'react'
import { getThemeScheme, hexFromArgb, ThemeMode } from '@nyanpasu/theme'
import { THEME_PRESET_SEEDS, THEME_VARIANT_SPECS } from '@nyanpasu/theme/spec'
import {
  AssistChip,
  buildInitialJsonSchemaDraftValues,
  Button,
  Checkbox,
  ChipGroup,
  ColorSchemeSwatch,
  ColorSchemeSwatchGroup,
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
  DateTimeField,
  Field,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FileDropZone,
  FileDropZoneFileSelected,
  FileDropZoneLoading,
  FileDropZonePlaceholder,
  FilterChip,
  HctColorPicker,
  HctColorPickerHexField,
  HctColorPickerPreset,
  HctColorPickerPresets,
  HctColorPickerSlider,
  HctColorPickerSliders,
  Input,
  InputChip,
  InputSelect,
  InputSelectContent,
  InputSelectControl,
  InputSelectError,
  InputSelectOption,
  JsonSchemaForm,
  Label,
  NumberStepper,
  NumericInput,
  PasswordInput,
  RadioCard,
  RadioGroup,
  RadioGroupItem,
  SearchField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  SuggestionChip,
  Switch,
  SwitchItem,
  Textarea,
  validateJsonSchemaValues,
  type JsonFormValue,
  type JsonObjectSchema,
  type JsonSchemaDraftValues,
  type UiSchemaElement,
} from '@nyanpasu/ui'
import { hctColorEngine } from '../../studio/hct-color-engine'
import { PageHeader, SpecimenCard } from '../../studio/stage'
import { buildTheme } from '../../studio/theme'

const INITIAL_INPUT_CHIPS = ['DIRECT', 'HK-Edge-01', 'geosite:cn'] as const

const TRANSFORM_SCHEMA = {
  type: 'object',
  required: ['endpoint'],
  properties: {
    enableSmart: {
      type: 'boolean',
      title: 'Enable Smart Routing',
      default: true,
    },
    mode: {
      type: 'string',
      title: 'Routing Mode',
      default: 'balanced',
      oneOf: [
        { const: 'balanced', title: 'Balanced' },
        { const: 'strict', title: 'Strict' },
      ],
    },
    endpoint: {
      type: 'string',
      title: 'Endpoint',
      minLength: 4,
    },
    retries: {
      type: 'integer',
      title: 'Max Retries',
      default: 3,
      minimum: 1,
      maximum: 10,
    },
  },
} as const satisfies JsonObjectSchema

const TRANSFORM_UI_SCHEMA = {
  type: 'VerticalLayout',
  elements: [
    { type: 'Control', scope: '#/properties/enableSmart' },
    {
      type: 'Control',
      scope: '#/properties/mode',
      rule: {
        effect: 'SHOW',
        condition: {
          scope: '#/properties/enableSmart',
          schema: { const: true },
        },
      },
    },
    { type: 'Control', scope: '#/properties/endpoint' },
    { type: 'Control', scope: '#/properties/retries' },
  ],
} as const satisfies UiSchemaElement

const SCHEME_SWATCH_SEED = '#3e64a7'

// Built on render: the generator is not loaded when this module is.
const schemeSwatches = () =>
  THEME_VARIANT_SPECS.map((variant) => {
    const scheme = getThemeScheme(
      buildTheme(SCHEME_SWATCH_SEED, { variant: variant.id }),
      ThemeMode.LIGHT,
    )

    return {
      value: variant.id,
      label: variant.label,
      colors: {
        primary: hexFromArgb(scheme.primary),
        secondary: hexFromArgb(scheme.secondary),
        tertiary: hexFromArgb(scheme.tertiary),
        surface: hexFromArgb(scheme.surface),
      },
    }
  })

export function InputsPage() {
  const swatches = useMemo(schemeSwatches, [])
  const [textValue, setTextValue] = useState('127.0.0.1:7890')
  const [portValue, setPortValue] = useState<number | null>(7890)
  const [searchValue, setSearchValue] = useState('')
  const [stepperValue, setStepperValue] = useState(4)
  const [dateTime, setDateTime] = useState('2026-11-27T09:30')
  const [selectValue, setSelectValue] = useState('mihomo')
  const [comboboxValue, setComboboxValue] = useState('tokyo-01')
  const [comboboxTags, setComboboxTags] = useState<string[]>([
    'wireguard',
    'hysteria2',
  ])
  const [droppedFile, setDroppedFile] = useState<string | null>(null)
  const [droppedBytes, setDroppedBytes] = useState<number>(0)
  const [switchChecked, setSwitchChecked] = useState(true)
  const [switchItemChecked, setSwitchItemChecked] = useState(false)
  const [checkboxChecked, setCheckboxChecked] = useState(true)
  const [sliderValue, setSliderValue] = useState(64)
  const [chipTcp, setChipTcp] = useState(true)
  const [chipUdp, setChipUdp] = useState(false)
  const [inputChips, setInputChips] = useState<string[]>([
    ...INITIAL_INPUT_CHIPS,
  ])
  const [selectedInputChip, setSelectedInputChip] = useState<string | null>(
    'HK-Edge-01',
  )
  const [chipActionStatus, setChipActionStatus] = useState('Idle')
  const [pickerColor, setPickerColor] = useState('#3e64a7')
  const [schemeVariant, setSchemeVariant] = useState('tonal_spot')
  const [secretValue, setSecretValue] = useState('nyanpasu-token-2026')
  const [dnsMode, setDnsMode] = useState('redir-host')
  const [routingCard, setRoutingCard] = useState('rule')
  const [fieldValue, setFieldValue] = useState('127.0.0.1:9090')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [fieldCheckbox, setFieldCheckbox] = useState(true)
  const [schemaValues, setSchemaValues] = useState<JsonSchemaDraftValues>(() =>
    buildInitialJsonSchemaDraftValues(TRANSFORM_SCHEMA, {}),
  )
  const [schemaRawNumbers, setSchemaRawNumbers] = useState<
    Record<string, string>
  >({})
  const schemaErrors = validateJsonSchemaValues(
    TRANSFORM_SCHEMA,
    schemaValues,
    schemaRawNumbers,
  )

  return (
    <div className="flex flex-col gap-6" data-slot="gallery-inputs-page">
      <PageHeader
        eyebrow="Components · Inputs"
        title="Inputs, Pickers & Selection Controls"
        description="Filled and outlined fields with adornments, PasswordInput, Field composition, RadioGroup & RadioCard, searchable comboboxes, file drop zones, numeric steppers, selects, switches, checkboxes, M3E chips, sliders, and HCT color picker."
        badges={[
          'Input',
          'PasswordInput',
          'Field',
          'RadioGroup',
          'RadioCard',
          'SearchField',
          'InputSelect',
          'Combobox',
          'FileDropZone',
          'NumberStepper',
          'DateTimeField',
          'Select',
          'Switch',
          'Checkbox',
          'Slider',
          'FilterChip',
          'AssistChip',
          'SuggestionChip',
          'InputChip',
          'HctColorPicker',
        ]}
      />

      <SpecimenCard
        title="Text, Numeric & Search Fields"
        description="Input and Textarea recommend the outlined variant (the M3E default); filled and underlined remain retained for constrained or inline rows."
        code={`<Input label="Controller Address" value={value} onChange={...} />
<Textarea label="System Proxy Bypass" rows={3} defaultValue="..." />
{/* Retained variants for dense/inline rows */}
<Input variant="filled" label="Mixed Port" value={value} onChange={...} />
<Input variant="underlined" label="Device Name" value={value} onChange={...} />
<SearchField variant="filled" value={query} onValueChange={setQuery} placeholder="Search rules..." clearLabel="Clear" />`}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            variant="filled"
            label="Controller Address (Filled)"
            value={textValue}
            onChange={(event) => setTextValue(event.target.value)}
          />
          <Input
            label="Controller Address (Outlined)"
            value={textValue}
            onChange={(event) => setTextValue(event.target.value)}
          />
          <Input
            variant="underlined"
            label="Device Name (Underlined)"
            value={textValue}
            onChange={(event) => setTextValue(event.target.value)}
          />
          <NumericInput
            label="Mixed Port (NumericInput)"
            value={portValue}
            min={1024}
            max={65535}
            onChange={setPortValue}
          />
          <Input
            label="Subscription Endpoint"
            startAdornment={<PublicRounded className="size-5" aria-hidden />}
            endAdornment={
              <span className="font-mono text-xs uppercase">.yaml</span>
            }
            defaultValue="https://example.com/profile"
          />
          <PasswordInput
            label="Core API Secret (PasswordInput)"
            startAdornment={<KeyRounded className="size-5" aria-hidden />}
            value={secretValue}
            onChange={(event) => setSecretValue(event.target.value)}
          />
          <div className="md:col-span-2">
            <Textarea
              label="System Proxy Bypass (Textarea)"
              rows={3}
              defaultValue="localhost;127.;192.168.;10.;172.16.;172.17.;172.18.;172.19.;172.20.;172.21.;172.22.;172.23.;172.24.;172.25.;172.26.;172.27.;172.28.;172.29.;172.30.;172.31.*"
            />
          </div>
          <div className="flex flex-col justify-center gap-2 md:col-span-2">
            <SearchField
              variant="basic"
              value={searchValue}
              onValueChange={setSearchValue}
              placeholder="Search connections or rules..."
              clearLabel="Clear search"
            />
          </div>
        </div>
      </SpecimenCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="Select & DateTimeField"
          description="Compound Radix Select with floating label semantics alongside React Aria DateTimeField."
          code={`<Select variant="outlined" value={core} onValueChange={setCore}>
  <SelectTrigger>
    <SelectValue placeholder="Choose core" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="mihomo">Mihomo</SelectItem>
    <SelectItem value="clash-rs">Clash RS</SelectItem>
  </SelectContent>
</Select>`}
        >
          <div className="flex flex-col gap-4">
            <Select
              variant="outlined"
              value={selectValue}
              onValueChange={setSelectValue}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select proxy core" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="mihomo">Mihomo (Meta)</SelectItem>
                <SelectItem value="mihomo-alpha">Mihomo Alpha</SelectItem>
                <SelectItem value="clash-rs">Clash RS</SelectItem>
              </SelectContent>
            </Select>

            <DateTimeField
              label="Scheduled Subscription Refresh"
              value={dateTime}
              onChange={setDateTime}
              locale="en-US"
              openCalendarLabel="Open calendar"
              clearLabel="Clear date"
            />
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="NumberStepper Variants"
          description="Outlined, filled, and tonal steppers supporting stacked and inline layouts."
          code={`<NumberStepper
  label="Retry Attempts"
  variant="tonal"
  layout="inline"
  value={count}
  min={0}
  max={10}
  decrementLabel="Decrease"
  incrementLabel="Increase"
  onChange={setCount}
/>`}
        >
          <div className="flex flex-col gap-4">
            <NumberStepper
              label="Outlined (inline)"
              variant="outlined"
              layout="inline"
              value={stepperValue}
              min={0}
              max={12}
              decrementLabel="Decrease"
              incrementLabel="Increase"
              onChange={setStepperValue}
            />
            <NumberStepper
              label="Filled (inline)"
              variant="filled"
              layout="inline"
              value={stepperValue}
              min={0}
              max={12}
              decrementLabel="Decrease"
              incrementLabel="Increase"
              onChange={setStepperValue}
            />
            <NumberStepper
              label="Tonal (inline)"
              variant="tonal"
              layout="inline"
              value={stepperValue}
              min={0}
              max={12}
              decrementLabel="Decrease"
              incrementLabel="Increase"
              onChange={setStepperValue}
            />
          </div>
        </SpecimenCard>
      </div>

      <SpecimenCard
        title="InputSelect"
        description="Pick a preset or type a number. Enter checks the range. Escape closes the list, then cancels the edit. The chip restores its previous value on invalid blur."
        slots={[
          'input-select-control',
          'input-select-unit',
          'input-select-option',
          'input-select-error',
        ]}
        code={`<InputSelect
  defaultValue={5}
  unit="s"
  rule={{kind: 'decimal', min: 1, max: 30, decimalScale: 1}}
  formatError={() => 'Enter 1–30 seconds with at most one decimal place.'}
  invalidBlurBehavior="keep"
>
  <InputSelectControl label="Timeout" toggleLabel="Timeout presets" />
  <InputSelectContent renderCustomAction={value => 'Use ' + value}>
    <InputSelectOption value={5} badge="Default" />
    <InputSelectOption value={10} />
  </InputSelectContent>
  <InputSelectError />
</InputSelect>`}
      >
        <div className="grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <InputSelect
              variant="chip"
              defaultValue={64}
              unit="MiB"
              rule={{ kind: 'integer', min: 32, max: 4096 }}
              formatError={() => 'Enter a whole number from 32 to 4096 MiB.'}
            >
              <div className="flex items-center justify-between gap-2">
                <span>Storage limit</span>
                <InputSelectControl
                  aria-label="Storage limit"
                  toggleLabel="Storage presets"
                />
              </div>
              <InputSelectContent
                renderCustomAction={(value) => 'Use ' + value}
              >
                {[16, 32, 64, 128, 256].map((value) => (
                  <InputSelectOption
                    key={value}
                    value={value}
                    disabled={value < 32}
                    badge={value === 64 ? 'Default' : undefined}
                  />
                ))}
              </InputSelectContent>
              <InputSelectError />
            </InputSelect>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>File count</span>
            <InputSelect
              variant="chip"
              defaultValue={7}
              disabled
              rule={{ kind: 'integer' }}
              formatError={() => 'Enter a whole number.'}
            >
              <InputSelectControl
                aria-label="File count"
                toggleLabel="File count presets"
              />
            </InputSelect>
          </div>
          <div className="flex flex-col gap-2">
            <InputSelect
              defaultValue={5}
              unit="s"
              rule={{ kind: 'decimal', min: 1, max: 30, decimalScale: 1 }}
              formatError={() =>
                'Enter 1–30 seconds with at most one decimal place.'
              }
              invalidBlurBehavior="keep"
            >
              <InputSelectControl
                label="Timeout"
                toggleLabel="Timeout presets"
              />
              <InputSelectContent
                align="start"
                renderCustomAction={(value) => 'Use ' + value}
              >
                {[2, 5, 10, 15, 30].map((value) => (
                  <InputSelectOption
                    key={value}
                    value={value}
                    badge={value === 5 ? 'Default' : undefined}
                  />
                ))}
              </InputSelectContent>
              <InputSelectError />
            </InputSelect>
          </div>
          <div className="flex flex-col gap-2">
            <InputSelect
              variant="filled"
              defaultValue={0}
              rule={{ kind: 'decimal', min: -1, max: 1, decimalScale: 2 }}
              formatError={() =>
                'Enter −1 to 1 with at most two decimal places.'
              }
              invalidBlurBehavior="keep"
            >
              <InputSelectControl
                label="Contrast"
                toggleLabel="Contrast presets"
              />
              <InputSelectContent
                align="start"
                surface="glass"
                renderCustomAction={(value) => 'Use ' + value}
              >
                {[-1, 0, 0.5, 1].map((value) => (
                  <InputSelectOption key={value} value={value} />
                ))}
              </InputSelectContent>
              <InputSelectError />
            </InputSelect>
          </div>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="Combobox & FileDropZone"
        description="Searchable single-select and multi-select Combobox built on Popover with keyboard navigation, paired with the platform-free M3E FileDropZone."
        slots={[
          'combobox-trigger',
          'combobox-input',
          'combobox-item',
          'file-drop-zone',
        ]}
        code={`<Combobox value={node} onValueChange={setNode}>
  <ComboboxTrigger>
    <ComboboxValue placeholder="Select exit node" />
  </ComboboxTrigger>
  <ComboboxContent>
    <ComboboxInput placeholder="Filter nodes..." />
    <ComboboxList>
      <ComboboxEmpty>No matching nodes.</ComboboxEmpty>
      <ComboboxGroup heading="Asia">
        <ComboboxItem value="tokyo-01">Tokyo 01 · 38ms</ComboboxItem>
      </ComboboxGroup>
    </ComboboxList>
  </ComboboxContent>
</Combobox>`}
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <Combobox value={comboboxValue} onValueChange={setComboboxValue}>
              <ComboboxTrigger aria-label="Exit node">
                <ComboboxValue placeholder="Select exit node" />
              </ComboboxTrigger>
              <ComboboxContent>
                <ComboboxInput placeholder="Search proxy nodes..." />
                <ComboboxList>
                  <ComboboxEmpty>No matching proxy nodes.</ComboboxEmpty>
                  <ComboboxGroup heading="Asia Pacific">
                    <ComboboxItem value="tokyo-01" keywords={['jp', 'japan']}>
                      Tokyo 01 · 38ms
                    </ComboboxItem>
                    <ComboboxItem
                      value="singapore-02"
                      keywords={['sg', 'singapore']}
                    >
                      Singapore 02 · 54ms
                    </ComboboxItem>
                    <ComboboxItem value="hongkong-03" keywords={['hk']}>
                      Hong Kong 03 · 29ms
                    </ComboboxItem>
                  </ComboboxGroup>
                  <ComboboxGroup heading="Europe & Americas">
                    <ComboboxItem value="frankfurt-01" keywords={['de']}>
                      Frankfurt 01 · 142ms
                    </ComboboxItem>
                    <ComboboxItem value="sanjose-04" keywords={['us']}>
                      San Jose 04 · 128ms
                    </ComboboxItem>
                  </ComboboxGroup>
                </ComboboxList>
              </ComboboxContent>
            </Combobox>

            <Combobox
              multiple
              value={comboboxTags}
              onValueChange={setComboboxTags}
            >
              <ComboboxTrigger aria-label="Allowed protocols">
                <ComboboxValue placeholder="Allowed protocols (multi-select)" />
              </ComboboxTrigger>
              <ComboboxContent>
                <ComboboxInput placeholder="Filter protocols..." />
                <ComboboxList>
                  <ComboboxEmpty>No matching protocols.</ComboboxEmpty>
                  <ComboboxItem value="wireguard">WireGuard</ComboboxItem>
                  <ComboboxItem value="hysteria2">Hysteria 2</ComboboxItem>
                  <ComboboxItem value="vless">VLESS Reality</ComboboxItem>
                  <ComboboxItem value="trojan">Trojan</ComboboxItem>
                  <ComboboxItem value="shadowsocks">Shadowsocks</ComboboxItem>
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          </div>

          <div className="flex flex-col justify-center gap-2">
            <FileDropZone
              accept={['.yaml', '.yml', '.json']}
              value={droppedFile}
              onChange={setDroppedFile}
              onFileRead={(content) =>
                setDroppedBytes(new Blob([content]).size)
              }
            >
              <FileDropZonePlaceholder className="flex flex-col items-center gap-1.5 text-center">
                <UploadFileRounded className="text-on-surface-variant size-7" />
                <span className="text-on-surface text-sm font-medium">
                  Drop a profile file or click to browse
                </span>
                <span className="text-on-surface-variant text-xs">
                  Supports .yaml, .yml, .json
                </span>
              </FileDropZonePlaceholder>
              <FileDropZoneLoading className="text-on-surface-variant text-xs">
                Reading file...
              </FileDropZoneLoading>
              <FileDropZoneFileSelected className="flex flex-col items-center gap-1 text-center">
                <UploadFileRounded className="text-primary size-7" />
                <span className="text-on-surface text-sm font-medium">
                  {droppedFile?.split(/[/\\]/).at(-1)}
                </span>
                <span className="text-on-surface-variant font-mono text-xs">
                  {droppedBytes} bytes loaded
                </span>
              </FileDropZoneFileSelected>
            </FileDropZone>

            {droppedFile && (
              <div className="flex justify-end">
                <Button
                  variant="basic"
                  onClick={() => {
                    setDroppedFile(null)
                    setDroppedBytes(0)
                  }}
                >
                  Clear file
                </Button>
              </div>
            )}
          </div>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="Switch, SwitchItem, Checkbox, FilterChip & Slider"
        description="Android 17 / M3E 52x32px Switch (24px thumb with symmetric 4px concentric inset, check/close icons, and motion spring) alongside Checkbox, FilterChip, and Slider."
        slots={[
          'switch',
          'switch-thumb',
          'switch-thumb-check',
          'switch-thumb-close',
          'slider',
        ]}
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={switchChecked}
                  onCheckedChange={setSwitchChecked}
                />
                <span>Allow LAN</span>
              </label>

              <label className="flex items-center gap-2 text-sm">
                <Switch checked loading aria-label="Loading switch" />
                <span>Syncing</span>
              </label>

              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={checkboxChecked}
                  onCheckedChange={(checked) =>
                    setCheckboxChecked(checked === true)
                  }
                />
                <span>IPv6</span>
              </label>
            </div>

            <SwitchItem
              checked={switchItemChecked}
              onCheckedChange={setSwitchItemChecked}
            >
              Auto-launch on login (SwitchItem)
            </SwitchItem>

            <ChipGroup aria-label="Protocol filters">
              <FilterChip pressed={chipTcp} onPressedChange={setChipTcp}>
                TCP
              </FilterChip>
              <FilterChip pressed={chipUdp} onPressedChange={setChipUdp}>
                UDP
              </FilterChip>
              <FilterChip defaultPressed>TLS 1.3</FilterChip>
              <FilterChip disabled>Disabled</FilterChip>
            </ChipGroup>
          </div>

          <div className="flex flex-col justify-center gap-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-on-surface font-medium">
                Latency Threshold
              </span>
              <span className="text-on-surface-variant font-mono tabular-nums">
                {sliderValue} ms
              </span>
            </div>
            <Slider
              aria-label="Latency threshold"
              min={0}
              max={200}
              step={2}
              value={sliderValue}
              onValueChange={setSliderValue}
            />
            <Slider
              aria-label="Compact latency threshold"
              size="sm"
              min={0}
              max={200}
              step={2}
              value={sliderValue}
              onValueChange={setSliderValue}
            />
          </div>
        </div>
      </SpecimenCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="RadioGroup & RadioCard"
          description="Mutually exclusive M3E radio controls with expressive spring inner-dot animation alongside rich selectable RadioCards."
          slots={[
            'radio-group',
            'radio-group-item',
            'radio-group-indicator',
            'radio-card',
            'radio-card-indicator',
          ]}
          code={`<RadioGroup value={mode} onValueChange={setMode}>
  <FieldControl>
    <RadioGroupItem id="dns-redir" value="redir-host" />
    <Label htmlFor="dns-redir">Redir-Host</Label>
  </FieldControl>
  <RadioCard
    value="rule"
    icon={<ShieldRounded className="size-5" />}
    title="Rule Mode"
    description="Route traffic using profile rulesets."
  />
</RadioGroup>`}
        >
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <span className="text-on-surface-variant text-xs font-medium">
                Standard RadioGroup
              </span>
              <RadioGroup
                aria-label="DNS enhanced mode"
                value={dnsMode}
                onValueChange={setDnsMode}
              >
                <FieldControl>
                  <RadioGroupItem id="gallery-dns-redir" value="redir-host" />
                  <Label htmlFor="gallery-dns-redir">Redir-Host</Label>
                </FieldControl>
                <FieldControl>
                  <RadioGroupItem id="gallery-dns-fakeip" value="fake-ip" />
                  <Label htmlFor="gallery-dns-fakeip">Fake-IP</Label>
                </FieldControl>
                <FieldControl>
                  <RadioGroupItem
                    id="gallery-dns-disabled"
                    value="disabled"
                    disabled
                  />
                  <Label htmlFor="gallery-dns-disabled" className="opacity-38">
                    Legacy (Disabled)
                  </Label>
                </FieldControl>
              </RadioGroup>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-on-surface-variant text-xs font-medium">
                Expressive RadioCard
              </span>
              <RadioGroup
                aria-label="Routing mode"
                value={routingCard}
                onValueChange={setRoutingCard}
              >
                <RadioCard
                  value="rule"
                  icon={<ShieldRounded className="size-5" />}
                  title="Rule Mode"
                  description="Match domains, IP ranges, and process names."
                />
                <RadioCard
                  value="global"
                  icon={<PublicRounded className="size-5" />}
                  title="Global Mode"
                  description="Forward all connections through the selected proxy."
                />
                <RadioCard
                  value="direct"
                  icon={<BoltRounded className="size-5" />}
                  title="Direct Mode"
                  description="Bypass proxies and connect directly."
                />
              </RadioGroup>
            </div>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="Field, Label, FieldDescription & FieldError"
          description="Accessible form field grouping with automatic ID wiring, inline control rows, and animated validation feedback."
          slots={[
            'field',
            'field-label',
            'field-description',
            'field-error',
            'field-control',
            'label',
          ]}
          controls={
            <Button
              variant="stroked"
              className="h-8 px-3 text-xs"
              onClick={() =>
                setFieldError((current) =>
                  current
                    ? null
                    : 'Controller address must include a host and port.',
                )
              }
            >
              {fieldError ? 'Clear Error' : 'Trigger Error'}
            </Button>
          }
          code={`<Field invalid={Boolean(error)} required>
  <FieldLabel>External Controller</FieldLabel>
  <Input value={value} aria-invalid={Boolean(error)} onChange={...} />
  <FieldDescription>Host and port for the REST API.</FieldDescription>
  <FieldError message={error} />
</Field>`}
        >
          <div className="flex flex-col gap-4">
            <Field
              controlId="gallery-controller-field"
              invalid={Boolean(fieldError)}
              required
            >
              <FieldLabel>External Controller</FieldLabel>
              <Input
                id="gallery-controller-field"
                aria-invalid={Boolean(fieldError)}
                aria-describedby="gallery-controller-field-description"
                value={fieldValue}
                onChange={(event) => {
                  setFieldValue(event.target.value)
                  if (fieldError) setFieldError(null)
                }}
              />
              <FieldDescription>
                Address bound by the Clash RESTful controller API.
              </FieldDescription>
              <FieldError message={fieldError} />
            </Field>

            <Field controlId="gallery-field-checkbox">
              <FieldControl>
                <Checkbox
                  id="gallery-field-checkbox"
                  checked={fieldCheckbox}
                  onCheckedChange={(checked) =>
                    setFieldCheckbox(checked === true)
                  }
                />
                <FieldLabel>Allow remote LAN access</FieldLabel>
              </FieldControl>
              <FieldDescription>
                Accept proxy connections from other devices on the same subnet.
              </FieldDescription>
            </Field>
          </div>
        </SpecimenCard>
      </div>

      <SpecimenCard
        title="M3E Chips (Assist, Suggestion, Input & ChipGroup)"
        description="Complete Material 3 Expressive chip family: AssistChip for contextual smart actions, SuggestionChip for dynamic recommendations, InputChip for user-entered removable tokens, and ChipGroup for wrapping layouts."
        slots={[
          'chip-group',
          'assist-chip',
          'suggestion-chip',
          'input-chip',
          'input-chip-remove',
        ]}
        controls={
          <div className="flex items-center gap-3">
            <span className="text-on-surface-variant font-mono text-xs">
              Last chip: {chipActionStatus}
            </span>
            {inputChips.length < INITIAL_INPUT_CHIPS.length && (
              <Button
                variant="tonal"
                size="xs"
                onClick={() => setInputChips([...INITIAL_INPUT_CHIPS])}
              >
                Restore Input Chips
              </Button>
            )}
          </div>
        }
        code={`<ChipGroup aria-label="Quick actions">
  <AssistChip leading={<BoltRounded />} onClick={testAll}>Test Latency</AssistChip>
  <SuggestionChip onClick={applySuggestion}>Low Latency (&lt; 80ms)</SuggestionChip>
  <InputChip
    leading={<TagRounded />}
    onRemove={() => removeTag('geosite:cn')}
    removeLabel="Remove geosite:cn"
  >
    geosite:cn
  </InputChip>
</ChipGroup>`}
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              AssistChip (Contextual Actions)
            </span>
            <ChipGroup aria-label="Assist actions">
              <AssistChip
                leading={<BoltRounded />}
                onClick={() => setChipActionStatus('Test Latency')}
              >
                Test Latency
              </AssistChip>
              <AssistChip
                variant="elevated"
                leading={<RefreshRounded />}
                onClick={() => setChipActionStatus('Refresh Subscriptions')}
              >
                Refresh Subscriptions
              </AssistChip>
              <AssistChip
                leading={<ScheduleRounded />}
                onClick={() => setChipActionStatus('Schedule Check')}
              >
                Schedule Check
              </AssistChip>
              <AssistChip disabled leading={<BoltRounded />}>
                Disabled
              </AssistChip>
            </ChipGroup>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              SuggestionChip (Dynamic Recommendations)
            </span>
            <ChipGroup aria-label="Suggested filters">
              <SuggestionChip
                onClick={() => setChipActionStatus('Suggestion: < 80ms')}
              >
                Latency &lt; 80ms
              </SuggestionChip>
              <SuggestionChip
                variant="elevated"
                leading={<PublicRounded />}
                onClick={() => setChipActionStatus('Suggestion: Japan Nodes')}
              >
                Japan Nodes
              </SuggestionChip>
              <SuggestionChip
                onClick={() => setChipActionStatus('Suggestion: Bypass LAN')}
              >
                Bypass LAN
              </SuggestionChip>
              <SuggestionChip disabled>Unavailable</SuggestionChip>
            </ChipGroup>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              InputChip (Selectable &amp; Removable Tokens)
            </span>
            <ChipGroup aria-label="Active rule tokens">
              {inputChips.map((chip) => (
                <InputChip
                  key={chip}
                  leading={<TagRounded />}
                  selected={selectedInputChip === chip}
                  onClick={() => {
                    setSelectedInputChip((current) =>
                      current === chip ? null : chip,
                    )
                    setChipActionStatus(`Selected: ${chip}`)
                  }}
                  onRemove={() => {
                    setInputChips((current) =>
                      current.filter((item) => item !== chip),
                    )
                    setChipActionStatus(`Removed: ${chip}`)
                  }}
                  removeLabel={`Remove ${chip}`}
                >
                  {chip}
                </InputChip>
              ))}
              <InputChip
                disabled
                leading={<TagRounded />}
                onRemove={() => {}}
                removeLabel="Remove locked token"
              >
                Locked Token
              </InputChip>
            </ChipGroup>
          </div>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="HctColorPicker (Standalone Sandbox)"
        description="Perceptually uniform Hue, Chroma, and Tone picker. Its color math is injected."
        code={`<HctColorPicker engine={engine} value={color} onValueChange={setColor}>
  <HctColorPickerPresets>...</HctColorPickerPresets>
  <HctColorPickerSliders>
    <HctColorPickerSlider channel="hue" label="Hue" />
    <HctColorPickerSlider channel="chroma" label="Chroma" />
    <HctColorPickerSlider channel="tone" label="Tone" />
  </HctColorPickerSliders>
  <HctColorPickerHexField label="Hex" />
</HctColorPicker>`}
      >
        <div className="max-w-md">
          <HctColorPicker
            engine={hctColorEngine}
            value={pickerColor}
            onValueChange={setPickerColor}
          >
            <HctColorPickerPresets className="flex flex-wrap gap-2">
              {THEME_PRESET_SEEDS.map((preset) => (
                <HctColorPickerPreset
                  key={preset.hex}
                  value={preset.hex}
                  label={preset.name}
                />
              ))}
            </HctColorPickerPresets>
            <HctColorPickerSliders className="mt-4 flex flex-col gap-2">
              <HctColorPickerSlider channel="hue" label="Hue" />
              <HctColorPickerSlider channel="chroma" label="Chroma" />
              <HctColorPickerSlider channel="tone" label="Tone" />
            </HctColorPickerSliders>
            <div className="mt-4">
              <HctColorPickerHexField label="Selected hex" />
            </div>
          </HctColorPicker>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="ColorSchemeSwatch"
        description="Android Wallpaper & style color options: a selectable tile that previews a generated scheme and morphs when selected."
        code={`<ColorSchemeSwatchGroup aria-label="Color scheme" value={variant} onValueChange={setVariant}>
  <ColorSchemeSwatch
    value="tonal_spot"
    label="Tonal Spot"
    colors={{ primary, secondary, tertiary, surface }}
  />
</ColorSchemeSwatchGroup>`}
      >
        <ColorSchemeSwatchGroup
          aria-label="Color scheme"
          value={schemeVariant}
          onValueChange={setSchemeVariant}
        >
          {swatches.map((swatch) => (
            <ColorSchemeSwatch key={swatch.value} {...swatch} />
          ))}
        </ColorSchemeSwatchGroup>
      </SpecimenCard>

      <SpecimenCard
        title="JsonSchemaForm"
        description="Renders a JSON Schema subset with a JSON Forms uiSchema as native controls; SHOW rules hide Routing Mode when smart routing is off, and validation issues surface as field errors."
        code={`<JsonSchemaForm
  schema={schema}
  uiSchema={uiSchema}
  values={values}
  rawNumberInputs={rawNumbers}
  errors={validateJsonSchemaValues(schema, values, rawNumbers)}
  onFieldChange={(key, next) => setValues((prev) => ({ ...prev, [key]: next }))}
  onRawNumberInputChange={(key, raw) => ...}
/>`}
      >
        <div className="max-w-md">
          <JsonSchemaForm
            schema={TRANSFORM_SCHEMA}
            uiSchema={TRANSFORM_UI_SCHEMA}
            values={schemaValues}
            rawNumberInputs={schemaRawNumbers}
            errors={schemaErrors}
            onFieldChange={(key: string, next: JsonFormValue | undefined) =>
              setSchemaValues((prev) => ({ ...prev, [key]: next }))
            }
            onRawNumberInputChange={(key, raw) =>
              setSchemaRawNumbers((prev) => {
                const { [key]: _removed, ...rest } = prev
                return raw === undefined ? rest : { ...rest, [key]: raw }
              })
            }
          />
        </div>
      </SpecimenCard>
    </div>
  )
}
