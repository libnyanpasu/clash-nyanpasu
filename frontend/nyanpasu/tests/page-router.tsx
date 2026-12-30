import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouteComponent,
} from '@tanstack/react-router'

/**
 * A router that shows `page` at `path`, with another page at `/elsewhere`, for
 * a page that needs a router to be rendered or to be left.
 */
export function createPageRouter(path: string, page: RouteComponent) {
  const root = createRootRoute()

  return createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path, component: page }),
      createRoute({
        getParentRoute: () => root,
        path: '/elsewhere',
        component: () => <p>elsewhere</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
}
