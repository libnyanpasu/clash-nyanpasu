import ArrowBackRounded from '~icons/material-symbols/arrow-back-rounded'
import BoltRounded from '~icons/material-symbols/bolt-rounded'
import DashboardOutlineRounded from '~icons/material-symbols/dashboard-outline-rounded'
import DashboardRounded from '~icons/material-symbols/dashboard-rounded'
import DescriptionRounded from '~icons/material-symbols/description-rounded'
import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import FolderRounded from '~icons/material-symbols/folder-rounded'
import PublicRounded from '~icons/material-symbols/public-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import SettingsOutlineRounded from '~icons/material-symbols/settings-outline-rounded'
import SettingsRounded from '~icons/material-symbols/settings-rounded'
import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import { useState } from 'react'
import { FIXED_ICON_HUES } from '@nyanpasu/theme/spec'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  AnimatedTabs,
  AnimatedTabsItem,
  AppBar,
  AppBarActions,
  AppBarExpandedTitle,
  AppBarLeading,
  AppBarTitle,
  BottomNavigationBar,
  BottomNavigationItem,
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DndGrid,
  DndGridItem,
  DndGridRoot,
  LauncherMenu,
  LauncherMenuChipButton,
  LauncherMenuGroup,
  LauncherMenuIconButton,
  LauncherMenuRow,
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarTrigger,
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
  NavigationSidebar,
  NavigationSidebarContent,
  NavigationSidebarItem,
  NavigationSidebarToggle,
  ScrollArea,
  SegmentedButton,
  SegmentedButtonItem,
  Separator,
  Sidebar,
  SidebarContent,
  SidebarProvider,
  Switch,
  type AppBarSurface,
  type AppBarVariant,
  type DndGridItemType,
} from '@nyanpasu/ui'
import { PageHeader, SpecimenCard } from '../../studio/stage'

const INITIAL_GRID_ITEMS: DndGridItemType[] = [
  { id: 'traffic', x: 0, y: 0, w: 2, h: 1 },
  { id: 'mode', x: 2, y: 0, w: 1, h: 1 },
  { id: 'rules', x: 0, y: 1, w: 1, h: 1 },
  { id: 'proxies', x: 1, y: 1, w: 2, h: 1 },
]

export function NavigationPage() {
  const [activeTab, setActiveTab] = useState('dashboard')
  const [activeBottomNav, setActiveBottomNav] = useState('dashboard')
  const [appBarVariant, setAppBarVariant] = useState<AppBarVariant>('large')
  const [appBarSurface, setAppBarSurface] = useState<AppBarSurface>('glass')
  const [appBarScrolled, setAppBarScrolled] = useState(false)
  const [activeListId, setActiveListId] = useState('blue')
  const [activeRailId, setActiveRailId] = useState('proxies')
  const [collapsibleOpen, setCollapsibleOpen] = useState(true)
  const [gridItems, setGridItems] = useState(INITIAL_GRID_ITEMS)

  return (
    <div className="flex flex-col gap-6" data-slot="gallery-navigation-page">
      <PageHeader
        eyebrow="Components · Navigation & Layout"
        title="Navigation, App Bars, Breadcrumbs, Sidebars & Grids"
        description="Compact BottomNavigationBar, pure Top AppBar, semantic Breadcrumb trails, spring-animated navigation rails, asymmetric NavigationList, pill tabs, menubars, accordions, collapsibles, and draggable dashboard grids."
        badges={[
          'BottomNavigationBar',
          'AppBar',
          'Breadcrumb',
          'AnimatedTabs',
          'NavigationList',
          'NavigationSidebar',
          'Sidebar',
          'Menubar',
          'LauncherMenu',
          'Accordion',
          'Collapsible',
          'ScrollArea',
          'Separator',
          'DndGrid',
        ]}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="BottomNavigationBar (Compact Mobile Navigation)"
          description="80px M3E navigation bar with shared-layout pill indicator (M3E fastSpatial spring), active/inactive icon swapping, dot & count badges, and edge-to-edge safe-area support."
          defaultSurface="canvas"
          slots={[
            'bottom-navigation-bar',
            'bottom-navigation-item',
            'bottom-navigation-indicator',
            'bottom-navigation-badge',
          ]}
          code={`<BottomNavigationBar value={tab} onValueChange={setTab}>
  <BottomNavigationItem value="dashboard" icon={<DashboardOutlineRounded />} activeIcon={<DashboardRounded />}>
    Dashboard
  </BottomNavigationItem>
  <BottomNavigationItem value="proxies" icon={<PublicRounded />} badge={12}>
    Proxies
  </BottomNavigationItem>
</BottomNavigationBar>`}
        >
          <div className="bg-surface-container-low dark:bg-surface rounded-extra-large border-outline-variant/40 mx-auto flex w-full max-w-md flex-col overflow-hidden border">
            <div className="flex h-28 flex-col items-center justify-center gap-1 p-4 text-center">
              <span className="text-on-surface text-sm font-semibold capitalize">
                {activeBottomNav}
              </span>
              <span className="text-on-surface-variant text-xs">
                Tap any destination to animate the active pill indicator.
              </span>
            </div>
            <BottomNavigationBar
              value={activeBottomNav}
              onValueChange={setActiveBottomNav}
            >
              <BottomNavigationItem
                value="dashboard"
                icon={<DashboardOutlineRounded />}
                activeIcon={<DashboardRounded />}
              >
                Home
              </BottomNavigationItem>
              <BottomNavigationItem
                value="proxies"
                icon={<PublicRounded />}
                badge={12}
              >
                Proxies
              </BottomNavigationItem>
              <BottomNavigationItem
                value="logs"
                icon={<TerminalRounded />}
                badge
              >
                Logs
              </BottomNavigationItem>
              <BottomNavigationItem
                value="settings"
                icon={<SettingsOutlineRounded />}
                activeIcon={<SettingsRounded />}
              >
                Settings
              </BottomNavigationItem>
            </BottomNavigationBar>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="Top AppBar & Breadcrumb"
          description="Route-agnostic M3E AppBar (small, medium, large) with solid or frosted-glass scroll separation, paired with an accessible hierarchical Breadcrumb trail."
          defaultSurface="canvas"
          slots={[
            'app-bar',
            'app-bar-title',
            'app-bar-expanded-title',
            'breadcrumb',
          ]}
          controls={
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedButton
                value={appBarVariant}
                onValueChange={(next) =>
                  setAppBarVariant(next as AppBarVariant)
                }
              >
                <SegmentedButtonItem value="small">Small</SegmentedButtonItem>
                <SegmentedButtonItem value="medium">Medium</SegmentedButtonItem>
                <SegmentedButtonItem value="large">Large</SegmentedButtonItem>
              </SegmentedButton>

              <SegmentedButton
                value={appBarSurface}
                onValueChange={(next) =>
                  setAppBarSurface(next as AppBarSurface)
                }
              >
                <SegmentedButtonItem value="solid">Solid</SegmentedButtonItem>
                <SegmentedButtonItem value="glass">Glass</SegmentedButtonItem>
              </SegmentedButton>

              <label className="flex items-center gap-2 text-xs font-medium">
                <Switch
                  checked={appBarScrolled}
                  onCheckedChange={setAppBarScrolled}
                />
                <span>Scrolled</span>
              </label>
            </div>
          }
        >
          <div className="flex flex-col gap-4">
            <div className="bg-surface rounded-extra-large border-outline-variant/40 overflow-hidden border">
              <AppBar
                variant={appBarVariant}
                surface={appBarSurface}
                scrolled={appBarScrolled}
                className="relative"
              >
                <AppBarLeading>
                  <Button icon variant="basic" aria-label="Go back">
                    <ArrowBackRounded className="size-5" />
                  </Button>
                </AppBarLeading>
                <AppBarTitle>Proxy Rules</AppBarTitle>
                <AppBarActions>
                  <Button icon variant="basic" aria-label="Search rules">
                    <SearchRounded className="size-5" />
                  </Button>
                </AppBarActions>
                <AppBarExpandedTitle>Proxy Rules</AppBarExpandedTitle>
              </AppBar>
              <div className="text-on-surface-variant p-4 text-xs leading-5">
                Toggle <strong>Scrolled</strong> to compress medium/large
                expanded headlines into the compact 64px top bar with tonal or
                glass separation.
              </div>
            </div>

            <div className="bg-surface-container-lowest dark:bg-surface-container rounded-large px-4 py-3">
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem>
                    <BreadcrumbLink
                      href="#settings"
                      onClick={(event) => event.preventDefault()}
                    >
                      Settings
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbEllipsis />
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbLink
                      href="#network"
                      onClick={(event) => event.preventDefault()}
                    >
                      Network
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbPage>DNS &amp; Fake-IP</BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>
          </div>
        </SpecimenCard>
      </div>

      <SpecimenCard
        title="AnimatedTabs (Pill & Default)"
        description="Shared-layout pill indicator matching Clash Nyanpasu's AppNavbar."
        slots={['animated-tabs-indicator', 'animated-tabs-item']}
        code={`<AnimatedTabs variant="pill" activeTab={tab} onChange={setTab}>
  <AnimatedTabsItem value="dashboard">Dashboard</AnimatedTabsItem>
  <AnimatedTabsItem value="proxies">Proxies</AnimatedTabsItem>
  <AnimatedTabsItem value="settings">Settings</AnimatedTabsItem>
</AnimatedTabs>`}
      >
        <div className="flex flex-col gap-4">
          <AnimatedTabs
            variant="pill"
            size="sm"
            activeTab={activeTab}
            onChange={setActiveTab}
            className="bg-surface-container-high! **:data-[slot=animated-tabs-indicator]:bg-secondary-container w-fit"
          >
            <AnimatedTabsItem
              value="dashboard"
              className="text-on-surface-variant data-[active=true]:text-on-secondary-container px-4"
            >
              Dashboard
            </AnimatedTabsItem>
            <AnimatedTabsItem
              value="proxies"
              className="text-on-surface-variant data-[active=true]:text-on-secondary-container px-4"
            >
              Proxies
            </AnimatedTabsItem>
            <AnimatedTabsItem
              value="profiles"
              className="text-on-surface-variant data-[active=true]:text-on-secondary-container px-4"
            >
              Profiles
            </AnimatedTabsItem>
            <AnimatedTabsItem
              value="settings"
              className="text-on-surface-variant data-[active=true]:text-on-secondary-container px-4"
            >
              Settings
            </AnimatedTabsItem>
          </AnimatedTabs>
        </div>
      </SpecimenCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="NavigationList (8 Fixed Hues + Cookie Morph)"
          description="Asymmetric grouped radii; clicking any row rounds all four corners and morphs its circular badge into a scalloped cookie."
          defaultSurface="canvas"
          slots={[
            'navigation-list',
            'navigation-list-item',
            'navigation-list-item-icon',
          ]}
        >
          <NavigationList className="p-0">
            <NavigationListGroup label="Fixed Icon Hues">
              {FIXED_ICON_HUES.slice(0, 4).map((hue) => (
                <NavigationListItem
                  key={hue.id}
                  active={activeListId === hue.id}
                  onClick={() => setActiveListId(hue.id)}
                >
                  <NavigationListItemIcon color={hue.id}>
                    <SettingsRounded />
                  </NavigationListItemIcon>
                  <NavigationListItemText
                    headline={`${hue.label} Container`}
                    supporting={`bg-${hue.id}-container · morphs on active`}
                  />
                </NavigationListItem>
              ))}
            </NavigationListGroup>
          </NavigationList>
        </SpecimenCard>

        <SpecimenCard
          title="NavigationSidebar (Collapsible Rail)"
          description="Steps one surface tone below AppNavbar and animates icon + label coordinates simultaneously on toggle."
          defaultSurface="canvas"
          slots={[
            'navigation-sidebar',
            'navigation-sidebar-item',
            'navigation-sidebar-toggle',
          ]}
        >
          <div className="bg-surface-container-low dark:bg-surface rounded-large relative flex h-80 overflow-hidden">
            <SidebarProvider defaultOpen>
              <NavigationSidebar className="h-full">
                <NavigationSidebarContent>
                  <NavigationSidebarItem
                    active={activeRailId === 'dashboard'}
                    icon={<DashboardRounded />}
                    onClick={() => setActiveRailId('dashboard')}
                  >
                    Dashboard
                  </NavigationSidebarItem>
                  <NavigationSidebarItem
                    active={activeRailId === 'proxies'}
                    icon={<PublicRounded />}
                    onClick={() => setActiveRailId('proxies')}
                  >
                    Proxies
                  </NavigationSidebarItem>
                  <NavigationSidebarItem
                    active={activeRailId === 'logs'}
                    icon={<TerminalRounded />}
                    onClick={() => setActiveRailId('logs')}
                  >
                    Logs
                  </NavigationSidebarItem>
                </NavigationSidebarContent>
                <NavigationSidebarToggle>Collapse</NavigationSidebarToggle>
              </NavigationSidebar>

              <div className="flex flex-1 flex-col justify-center p-5 text-xs">
                <div className="text-on-surface font-semibold">
                  Active rail item: {activeRailId}
                </div>
                <p className="text-on-surface-variant mt-1 leading-5">
                  Click the bottom toggle to morph between expanded (200px) and
                  compact rail (88px).
                </p>
              </div>
            </SidebarProvider>
          </div>
        </SpecimenCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="Menubar & LauncherMenu"
          description="Desktop titlebar Menubar paired with the compact icon/chip LauncherMenu."
          slots={['menubar', 'menubar-trigger']}
        >
          <div className="flex flex-col gap-5">
            <Menubar>
              <MenubarMenu>
                <MenubarTrigger>File</MenubarTrigger>
                <MenubarContent>
                  <MenubarItem>
                    <DescriptionRounded className="size-4" />
                    <span>New Profile</span>
                  </MenubarItem>
                  <MenubarItem>
                    <FolderRounded className="size-4" />
                    <span>Open Config Directory</span>
                  </MenubarItem>
                  <MenubarSeparator />
                  <MenubarItem>Reload Core</MenubarItem>
                </MenubarContent>
              </MenubarMenu>
              <MenubarMenu>
                <MenubarTrigger>View</MenubarTrigger>
                <MenubarContent>
                  <MenubarItem>Toggle Rail</MenubarItem>
                  <MenubarItem>Inspector</MenubarItem>
                </MenubarContent>
              </MenubarMenu>
            </Menubar>

            <Separator />

            <LauncherMenu className="max-w-xs">
              <LauncherMenuGroup>
                <LauncherMenuRow>
                  <LauncherMenuIconButton aria-label="Quick boost">
                    <BoltRounded className="size-5" />
                  </LauncherMenuIconButton>
                  <LauncherMenuChipButton>Rule Mode</LauncherMenuChipButton>
                  <LauncherMenuChipButton>TUN</LauncherMenuChipButton>
                </LauncherMenuRow>
              </LauncherMenuGroup>
            </LauncherMenu>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="Accordion, Collapsible, Sidebar, ScrollArea & Separator"
          description="Collapsible sections with M3E spring height/opacity transitions and custom-styled scroll containers."
          slots={['collapsible', 'collapsible-trigger', 'collapsible-content']}
        >
          <div className="flex flex-col gap-4">
            <Collapsible
              open={collapsibleOpen}
              onOpenChange={setCollapsibleOpen}
              className="bg-surface-container-low rounded-large p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-on-surface text-xs font-semibold">
                  Advanced DNS Diagnostics
                </span>
                <CollapsibleTrigger asChild>
                  <Button variant="basic" className="h-8 gap-1 px-3 text-xs">
                    <span>{collapsibleOpen ? 'Hide' : 'Show'}</span>
                    <ExpandMoreRounded
                      aria-hidden="true"
                      className={`size-4 transition-transform motion-reduce:transition-none ${collapsibleOpen ? 'rotate-180' : ''}`}
                    />
                  </Button>
                </CollapsibleTrigger>
              </div>
              <CollapsibleContent className="pt-2">
                <div className="bg-surface-container-lowest dark:bg-surface-container text-on-surface-variant rounded-medium p-3 text-xs leading-5">
                  CollapsibleContent keeps mounted during exit via
                  AnimatePresence + forceMount and animates smoothly with
                  M3E_MOTION springs.
                </div>
              </CollapsibleContent>
            </Collapsible>

            <Accordion defaultValue="surfaces">
              <AccordionItem value="surfaces">
                <AccordionTrigger>Why no hairline borders?</AccordionTrigger>
                <AccordionContent className="text-on-surface-variant text-xs leading-5">
                  Adjacent Android 17 surface container tones create crisp
                  hierarchy without accumulating visual lines.
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="tokens">
                <AccordionTrigger>Single CSS token source</AccordionTrigger>
                <AccordionContent className="text-on-surface-variant text-xs leading-5">
                  Both @nyanpasu/nyanpasu and @nyanpasu/gallery import
                  @nyanpasu/theme/styles/tokens.css and @nyanpasu/ui/styles.css.
                </AccordionContent>
              </AccordionItem>
            </Accordion>

            <div className="bg-surface-container-low dark:bg-surface rounded-large h-28 overflow-hidden">
              <Sidebar className="h-full">
                <SidebarContent className="border-outline-variant/30 w-28 border-r p-2 text-xs">
                  Sidebar pane
                </SidebarContent>
                <ScrollArea className="h-full flex-1 p-3 text-xs">
                  <div className="space-y-2">
                    <div className="font-medium">ScrollArea content</div>
                    <Separator />
                    <p className="text-on-surface-variant">
                      Line 1 · Custom themed thumb via ScrollArea primitive.
                    </p>
                    <p className="text-on-surface-variant">
                      Line 2 · Smooth vertical scrolling inside bounded layouts.
                    </p>
                    <p className="text-on-surface-variant">
                      Line 3 · Matches app scrollbar styling automatically.
                    </p>
                  </div>
                </ScrollArea>
              </Sidebar>
            </div>
          </div>
        </SpecimenCard>
      </div>

      <SpecimenCard
        title="DndGrid (Interactive Dashboard Grid)"
        description="Drag tiles to rearrange layout cells; backs Clash Nyanpasu's customizable dashboard."
        defaultSurface="canvas"
      >
        <DndGridRoot>
          <DndGrid
            items={gridItems}
            onLayoutChange={setGridItems}
            disabled={false}
            minCellSize={110}
            gap={10}
            size={{ cols: 3, rows: 2 }}
          >
            {(item) => (
              <DndGridItem key={item.id} id={item.id}>
                <div className="bg-surface-container-lowest dark:bg-surface-container rounded-large flex h-full w-full cursor-grab items-center justify-between p-4 active:cursor-grabbing">
                  <div>
                    <div className="text-on-surface text-sm font-semibold capitalize">
                      {item.id}
                    </div>
                    <div className="text-on-surface-variant font-mono text-[11px]">
                      {item.w}×{item.h}
                    </div>
                  </div>
                  <DashboardRounded className="text-primary size-5" />
                </div>
              </DndGridItem>
            )}
          </DndGrid>
        </DndGridRoot>
      </SpecimenCard>
    </div>
  )
}
