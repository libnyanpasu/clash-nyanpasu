import type {
  CreateRemoteAccessTokenRequest,
  Grant,
  HttpAccessConfig,
} from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { invokeMutation, invokeQuery } from '../ipc/query-options'
import { useSetting } from '../ipc/use-settings'
import { useQueryApi } from '../provider/rpc-provider'

/** The HTTP server's state, which every caller that reads the system may watch. */
export function useHttpServerStatus() {
  const api = useQueryApi()

  const statusOptions = api.queries.getHttpServerStatus()

  return useQuery({
    queryKey: statusOptions.queryKey,
    queryFn: async () => await invokeQuery(statusOptions),
    refetchInterval: 2000,
  })
}

/**
 * The HTTP server's state and its remote-access settings.
 *
 * The status never carries a credential; its certificate fingerprint is public to every TLS
 * client. The launch URL, which logs a caller in, is created on
 * demand by a mutation and handed straight to the opener, so it is never kept in the query cache.
 */
export function useRemoteAccess() {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const remoteAccess = useSetting('remote_access')

  const statusKey = api.queries.getHttpServerStatus().queryKey
  const status = useHttpServerStatus()

  const certificateKey = api.queries.getRemoteAccessCertificate().queryKey

  const setCommand = api.mutations.setRemoteAccess()
  const update = useMutation({
    mutationKey: setCommand.mutationKey,
    // The command replaces the whole section, so a change is merged into the committed one. Keep
    // the whole outcome so committed_degraded remains a committed result.
    mutationFn: async (patch: HttpAccessConfig) => {
      const current = remoteAccess.value
      if (current == null) {
        throw new Error('The remote access settings have not loaded yet.')
      }

      return await invokeMutation(setCommand, {
        config: { ...current, http: { ...current.http, ...patch } },
      })
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: statusKey }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getAppSettings().queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getAppConfig().queryKey,
        }),
        // A listener that starts serving HTTPS generates the first certificate.
        queryClient.invalidateQueries({ queryKey: certificateKey }),
      ]),
  })

  const resetCertificateCommand = api.mutations.resetRemoteAccessTls()
  const resetCertificate = useMutation({
    mutationKey: resetCertificateCommand.mutationKey,
    mutationFn: async () => await invokeMutation(resetCertificateCommand),
    // The listener restarts with the new certificate, whose fingerprint the status reports.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: statusKey }),
        queryClient.invalidateQueries({ queryKey: certificateKey }),
      ]),
  })

  const launchCommand = api.mutations.createHttpLaunchUrl()
  const openCommand = api.mutations.openWebUrl()
  const openInBrowser = useMutation({
    mutationKey: launchCommand.mutationKey,
    mutationFn: async () => {
      const url = await invokeMutation(launchCommand)
      if (url != null) {
        await invokeMutation(openCommand, { url })
      }
    },
  })

  const codeCommand = api.mutations.issueHttpLaunchCode()
  /** A single-use sign-in code, for a page that opens the web interface itself. */
  const issueLaunchCode = useMutation({
    mutationKey: codeCommand.mutationKey,
    mutationFn: async (grant: Grant) =>
      await invokeMutation(codeCommand, { grant }),
    gcTime: 0,
  })

  return {
    status,
    /** The committed settings, not the listener: a failed bind leaves them on. */
    http:
      remoteAccess.value == null ? undefined : (remoteAccess.value.http ?? {}),
    update,
    resetCertificate,
    openInBrowser,
    issueLaunchCode,
  }
}

/**
 * The local socket the command-line tool and agents connect through, and its switch. It is off by
 * default and only the desktop app can turn it on, since the CLI reaches the app through it.
 */
export function useLocalSocket() {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const remoteAccess = useSetting('remote_access')

  const statusOptions = api.queries.getLocalSocketStatus()
  const status = useQuery({
    queryKey: statusOptions.queryKey,
    queryFn: async () => await invokeQuery(statusOptions),
    refetchInterval: 2000,
  })

  const setCommand = api.mutations.setRemoteAccess()
  const setEnabled = useMutation({
    mutationKey: setCommand.mutationKey,
    // The command replaces the whole section, so only the switch is merged into the committed
    // one and the HTTP settings stay as they are.
    mutationFn: async (enabled: boolean) => {
      const current = remoteAccess.value
      if (current == null) {
        throw new Error('The remote access settings have not loaded yet.')
      }

      return await invokeMutation(setCommand, {
        config: { ...current, local_socket: { enabled } },
      })
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: statusOptions.queryKey }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getAppSettings().queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getAppConfig().queryKey,
        }),
      ]),
  })

  return {
    status,
    /** The committed setting, not the listener: a failed bind leaves it on. */
    enabled:
      remoteAccess.value == null
        ? undefined
        : (remoteAccess.value.local_socket?.enabled ?? false),
    setEnabled,
  }
}

/**
 * The local root clients trust and the short-lived certificate it issued to the listener, both
 * readable while nothing listens; the platform's viewer and a file export for the root.
 */
export function useRemoteAccessCertificate() {
  const api = useQueryApi()

  const certificateOptions = api.queries.getRemoteAccessCertificate()
  const query = useQuery({
    queryKey: certificateOptions.queryKey,
    queryFn: async () => await invokeQuery(certificateOptions),
  })

  const openCommand = api.mutations.openRemoteAccessCertificate()
  const openInViewer = useMutation({
    mutationKey: openCommand.mutationKey,
    mutationFn: async () => await invokeMutation(openCommand),
  })

  const exportCommand = api.mutations.exportRemoteAccessAuthority()
  const exportAuthority = useMutation({
    mutationKey: exportCommand.mutationKey,
    mutationFn: async () => await invokeMutation(exportCommand),
  })

  const pemOptions = api.queries.getRemoteAccessAuthorityPem()
  /** Reads the root as PEM text, for a page that saves it itself. */
  const readAuthorityPem = useMutation({
    mutationFn: async () => await invokeQuery(pemOptions),
  })

  return { query, openInViewer, exportAuthority, readAuthorityPem }
}

/**
 * The IPv4 networks this computer is attached to, which the LAN listen scope may allow. Read
 * fresh on every mount, since interfaces such as a VPN come and go.
 */
export function useLocalNetworks({ enabled }: { enabled: boolean }) {
  const api = useQueryApi()

  const listOptions = api.queries.listLocalNetworks()

  return useQuery({
    queryKey: listOptions.queryKey,
    queryFn: async () => await invokeQuery(listOptions),
    enabled,
    staleTime: 0,
  })
}

/**
 * The access tokens' metadata and their administration. A token's secret is returned once, by the
 * creating mutation, and is not kept: the mutation is dropped as soon as nothing observes it.
 */
export function useRemoteAccessTokens() {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const listOptions = api.queries.listRemoteAccessTokens()
  const query = useQuery({
    queryKey: listOptions.queryKey,
    queryFn: async () => await invokeQuery(listOptions),
  })

  const createCommand = api.mutations.createRemoteAccessToken()
  const create = useMutation({
    mutationKey: createCommand.mutationKey,
    mutationFn: async (request: CreateRemoteAccessTokenRequest) =>
      await invokeMutation(createCommand, { request }),
    gcTime: 0,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: listOptions.queryKey }),
  })

  const revokeCommand = api.mutations.revokeRemoteAccessToken()
  const revoke = useMutation({
    mutationKey: revokeCommand.mutationKey,
    mutationFn: async (id: string) =>
      await invokeMutation(revokeCommand, { id }),
    // Revoking a token also ends the browser sessions it opened.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: listOptions.queryKey }),
        queryClient.invalidateQueries({
          queryKey: api.queries.listRemoteBrowserSessions().queryKey,
        }),
      ]),
  })

  return { query, create, revoke }
}

/** The signed-in browsers' metadata and their revocation. */
export function useRemoteBrowserSessions() {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const listOptions = api.queries.listRemoteBrowserSessions()
  const query = useQuery({
    queryKey: listOptions.queryKey,
    queryFn: async () => await invokeQuery(listOptions),
    refetchInterval: 10_000,
  })

  const revokeCommand = api.mutations.revokeRemoteBrowserSession()
  const revoke = useMutation({
    mutationKey: revokeCommand.mutationKey,
    mutationFn: async (id: string) =>
      await invokeMutation(revokeCommand, { id }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: listOptions.queryKey }),
  })

  return { query, revoke }
}
