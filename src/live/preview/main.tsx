import { createRoot } from 'react-dom/client'
import '../../index.css'
import '../../styles/gameDesignSystem.css'
import '../../styles/gameAccessibility.css'
import '../../components/layout/AppShell.css'
import '../../screens/GameScreen/GameScreen.css'
import '../../components/ui/TvZone.css'
import '../../components/ui/TvZoneEnhancements.css'
import LivePreviewApp from './LivePreviewApp'
import { LivePreviewClient } from './client'

// Reuse the shipped presentation, without mounting App, the singleton game
// store, persistence, auth, ads or any local gameplay controller.
document.body.classList.add('experiment-game-chrome-refined')
document.documentElement.lang = 'bg'
let storage: Storage | undefined
try {
  storage = window.sessionStorage
} catch {
  // Exact retries still work in memory when browser storage is unavailable.
}
const root = document.getElementById('root')
if (!root) throw new Error('Missing LIVE preview root')
createRoot(root).render(<LivePreviewApp client={new LivePreviewClient({ storage })} />)
