import { useNavigate } from 'react-router'
import { NavButton } from '@/components/NavButton'
import { ProfileButton } from '@/components/ProfileButton'
import { LiveElo } from '@/components/LiveElo'
import { isAdmin } from '@/lib/auth/roles'
import { useAuth } from '@/lib/auth/useAuth'
import { useActiveMatch } from '@/lib/matchmaking/useMatchmaking'
import { SpectateTab } from '@/components/SpectateTab'
import { NotificationButton } from '@/components/NotificationButton'

export function Home() {
  const { user, profile } = useAuth()
  const activeMatch = useActiveMatch(user?.uid)
  
  const navigate = useNavigate()

  function navPortal(location: string) {
    navigate(location)
  }

  return (
    <main className="h-screen flex flex-col overflow-hidden">
      <header className="relative flex flex-wrap items-center justify-between gap-4 bg-linear-to-r from-accent-base-start from-10% via-accent-base-middle via-70% to-accent-base-end to-90% border-b-4 border-accent-start px-4 py-4 sm:px-12 sm:py-6">
        <h1 className="whitespace-nowrap text-3xl font-bold sm:text-4xl">Clash of Jams</h1>
        <div className="ml-auto flex w-full min-w-0 items-center justify-end gap-3 sm:w-auto sm:gap-4">
          <NotificationButton uid={profile?.uid ?? ""}/>
          <LiveElo />
          <ProfileButton
            className="w-36 min-w-0 sm:w-50 sm:shrink-0"
            username={profile?.displayName ?? user?.email ?? '…'}
            userAvatar={profile?.avatarUrl ?? '../../favicon.svg'}
          />
        </div>
      </header>

      <div className="px-6 py-6 flex-1 min-h-0 overflow-y-auto">
        <div className="w-full grid grid-cols-1 gap-6 lg:grid-cols-[1fr_2fr] lg:gap-12">
          <nav className="flex flex-col gap-4 justify-center lg:gap-6">
            <NavButton onClick={() => navPortal('/scenario_search')}>Solo Play</NavButton>

            <NavButton onClick={() => navPortal('/multiplayer_connect')}>
              {activeMatch ? 'Rejoin Multiplayer' : 'Online Play'}
            </NavButton>

            <NavButton onClick={() => navPortal('/recent_matches')}>Recent Matches</NavButton>

            <NavButton onClick={() => navPortal('/leaderboards')}>Leaderboards</NavButton>

            <NavButton onClick={() => navPortal('/scenario_editor')}>Scenario Editor</NavButton>

            <NavButton onClick={() => navPortal('/scenario_difficulty')}>Scenario Difficulty</NavButton>

            <NavButton onClick={() => navPortal('/tuner')}>Tuner</NavButton>

            <NavButton onClick={() => navPortal('/settings')}>Settings</NavButton>

            {isAdmin(profile) && (
              <NavButton onClick={() => navPortal('/admin')}>Moderation</NavButton>
            )}
          </nav>

          <div className="min-w-0 space-y-4">
            <div className="flex justify-end"><SpectateTab uid={user?.uid} /></div>
            <section className="aspect-video w-full rounded-xl border-4 border-accent-start bg-linear-to-br from-accent-base-start from-10 via-accent-base-middle via-80 to-accent-base-end to-90 overflow-hidden">
              <img
                src="../../favicon.svg"
                alt="Clash of Jams Preview"
                className="w-full h-full object-cover"
              />
            </section>
          </div>
        </div>
      </div>
    </main>
  )
}