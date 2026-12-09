import { BrowserRouter, Navigate, Route, Routes } from 'react-router'

import { RequireAuth } from '@/components/RequireAuth'
import { AuthProvider } from '@/lib/auth/AuthProvider'
import { Home } from '@/pages/Home'
import { Login } from '@/pages/Login'
import { SignUp } from '@/pages/SignUp'
import { UserProfile } from '@/pages/user-profiles/UserProfile'
import { EditProfile } from '@/pages/user-profiles/EditProfile'
import { MyFriends } from '@/pages/social/MyFriends'
import { FindFriends } from '@/pages/social/FindFriends'
import { MyCommunities } from '@/pages/social/MyCommunities'
import { FindCommunities } from '@/pages/social/FindCommunities'
import { SharedScores } from '@/pages/social/SharedScores'
import { Settings } from '@/pages/Settings'
import { Tuner } from '@/pages/Tuner'
import { ScenarioEditor } from '@/pages/ScenarioEditor'
import { ScenarioSearch } from '@/pages/ScenarioSearch'
import { ScenarioDifficulty } from '@/pages/ScenarioDifficulty'
import { MultiplayerConnect } from '@/pages/MultiplayerConnect'
import { SpectatorMatch } from '@/pages/SpectatorMatch'
import { MultiplayerSession } from '@/pages/MultiplayerSession'
import { AudioLab } from '@/pages/AudioLab'
import { PlayScenario } from '@/pages/PlayScenario'
import { PlayHistory } from '@/pages/PlayHistory'
import { PlaylistDetail } from '@/pages/PlaylistDetail'
import { Playlists } from '@/pages/Playlists'
import { EloLeaderboard } from '@/pages/EloLeaderboard'
import { RatingHistory } from '@/pages/RatingHistory'
import OnlineStatusManager from '@/context/StatusManager'
import { PublicProfile } from '@/pages/user-profiles/PublicProfile'
import { InvitationMatchWaiting } from '@/pages/InvitationMatchWaiting'
import { UserCommunity } from '@/pages/Community'
import { Notifications } from '@/pages/Notifications'
import { AdminDashboard } from '@/pages/AdminDashboard'
import { RequireAdmin } from '@/components/RequireAdmin'

/** Everything behind RequireAuth; /login and /signup are the only public routes. */
const PROTECTED_ROUTES = [
  { path: '/home', element: <Home /> },
  { path: '/profile', element: <UserProfile /> },
  { path: '/profile/:uid', element: <PublicProfile />},
  { path: '/profile/edit_profile', element: <EditProfile /> },
  { path: '/social/my_friends', element: <MyFriends /> },
  { path: '/social/find_friends', element: <FindFriends /> },
  { path: '/social/my_communities', element: <MyCommunities /> },
  { path: '/social/find_communities', element: <FindCommunities /> },
  { path: '/social/shared_scores', element: <SharedScores /> },
  { path: '/community/:communityId', element: <UserCommunity /> },
  { path: '/settings', element: <Settings /> },
  { path: '/tuner', element: <Tuner /> },
  { path: '/scenario_editor', element: <ScenarioEditor /> },
  { path: '/scenario_search', element: <ScenarioSearch /> },
  { path: '/scenario_difficulty', element: <ScenarioDifficulty /> },
  { path: '/multiplayer_connect', element: <MultiplayerConnect /> },
  { path: "/multiplayer/friend-challenges/new/:friendUid", element: <InvitationMatchWaiting /> },
  { path: "/multiplayer/community-challenges/new/:communityId/:memberUid", element: <InvitationMatchWaiting />, },
  { path: "/multiplayer/invitations/:invitationId", element: <InvitationMatchWaiting />, },
  { path: '/multiplayer/:matchId', element: <MultiplayerSession /> },
  { path: '/spectate/:matchId', element: <SpectatorMatch /> },
  { path: '/audio_lab', element: <AudioLab /> },
  { path: '/play/:scenarioId', element: <PlayScenario /> },
  { path: '/play_history', element: <PlayHistory /> },
  { path: '/playlists', element: <Playlists /> },
  { path: '/playlists/:playlistId', element: <PlaylistDetail /> },
  { path: '/leaderboards', element: <EloLeaderboard /> },
  { path: '/recent_matches', element: <RatingHistory /> },
  { path: '/ratings', element: <Navigate to="/recent_matches" replace /> },
  { path: '/notifications', element: <Notifications />},
  {
    path: '/admin',
    element: (
      <RequireAdmin>
        <AdminDashboard />
      </RequireAdmin>
    ),
  },
]

/** The route table, separate from the router so tests can mount it in a MemoryRouter. */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/home" replace />} />
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<SignUp />} />
      {PROTECTED_ROUTES.map(({ path, element }) => (
        <Route key={path} path={path} element={<RequireAuth>{element}</RequireAuth>} />
      ))}
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <OnlineStatusManager />
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  )
}