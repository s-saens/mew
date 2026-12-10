import { useEffect, type ComponentProps } from 'react'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { deferredComponent } from './deferred-component'
import { loadProjectCatalogPanel, prepareProjectCatalog, preparedProjectCatalogPanel } from './project-catalog-cache'
import { PanelLoading } from './startup-screen'

const Panel = deferredComponent(loadProjectCatalogPanel, <PanelLoading transparent />, { suspend: false, prepared: preparedProjectCatalogPanel })

export function DeferredProjectCatalogPanel(props: ComponentProps<typeof Panel>) {
  const { fetchProjectRegistry } = useWorkspaceApi()
  useEffect(() => prepareProjectCatalog(fetchProjectRegistry), [fetchProjectRegistry])
  return <Panel {...props} />
}
