import type { ComponentType, SVGProps } from 'react'
import {
  Book,
  Brain,
  Bug,
  CodeBrackets,
  Compass,
  Cpu,
  Flash,
  GitBranch,
  Group,
  Network,
  Palette,
  Rocket,
  ShieldCheck,
  Sparks,
  Terminal,
  TestTube,
} from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import { AGENT_TEAM_ICONS, DEFAULT_TEAM_ICON, isAgentTeamIcon, type AgentTeamIconId } from '../../shared/agent-teams'

type IconComponent = ComponentType<SVGProps<SVGSVGElement>>

const ICON_COMPONENTS: Record<AgentTeamIconId, IconComponent> = {
  group: Group,
  brain: Brain,
  code: CodeBrackets,
  sparks: Sparks,
  rocket: Rocket,
  bug: Bug,
  shield: ShieldCheck,
  compass: Compass,
  cpu: Cpu,
  flask: TestTube,
  book: Book,
  flash: Flash,
  git: GitBranch,
  terminal: Terminal,
  palette: Palette,
  network: Network,
}

export function teamIconLabel(id: AgentTeamIconId): string {
  switch (id) {
    case 'group': return uiText('팀')
    case 'brain': return uiText('설계·분석')
    case 'code': return uiText('개발')
    case 'sparks': return uiText('창작·AI')
    case 'rocket': return uiText('출시·배포')
    case 'bug': return uiText('디버그')
    case 'shield': return uiText('보안·검증')
    case 'compass': return uiText('탐색')
    case 'cpu': return uiText('시스템')
    case 'flask': return uiText('실험·테스트')
    case 'book': return uiText('문서')
    case 'flash': return uiText('고속 작업')
    case 'git': return uiText('Git·브랜치')
    case 'terminal': return uiText('터미널')
    case 'palette': return uiText('디자인·UI')
    case 'network': return uiText('협업 네트워크')
  }
}

export function resolveTeamIcon(id?: string | null): AgentTeamIconId {
  return isAgentTeamIcon(id) ? id : DEFAULT_TEAM_ICON
}

export function teamIconComponent(id?: string | null): IconComponent {
  return ICON_COMPONENTS[resolveTeamIcon(id)]
}

export function AgentTeamGlyph({
  icon,
  size = 15,
  className = '',
}: {
  icon?: string | null
  size?: number
  className?: string
}) {
  const props = { width: size, height: size, className, 'aria-hidden': true as const }
  switch (resolveTeamIcon(icon)) {
    case 'brain': return <Brain {...props} />
    case 'code': return <CodeBrackets {...props} />
    case 'sparks': return <Sparks {...props} />
    case 'rocket': return <Rocket {...props} />
    case 'bug': return <Bug {...props} />
    case 'shield': return <ShieldCheck {...props} />
    case 'compass': return <Compass {...props} />
    case 'cpu': return <Cpu {...props} />
    case 'flask': return <TestTube {...props} />
    case 'book': return <Book {...props} />
    case 'flash': return <Flash {...props} />
    case 'git': return <GitBranch {...props} />
    case 'terminal': return <Terminal {...props} />
    case 'palette': return <Palette {...props} />
    case 'network': return <Network {...props} />
    default: return <Group {...props} />
  }
}

export { AGENT_TEAM_ICONS }
