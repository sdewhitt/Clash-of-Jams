# Validation matrix

User story #86: every rule a form enforces, the message the player sees when they break
it, and the test that checks the message. If you add a rule, add a row and a test.

**How messages are produced**

- **Our own rules** throw an `Error` whose message is written for the player.
- **Firebase failures** go through `friendlyError()` in [frontend/src/lib/errors.ts](../frontend/src/lib/errors.ts), which turns raw Firebase text into one of the general messages in the last section.
- **Backend rejections** come back from the API as `detail`. Even a pydantic 422 is a sentence, because [backend/app/validation.py](../backend/app/validation.py) rewrites it.
- **Forms with `noValidate`** never let the browser's own tooltips replace our messages.

Test paths are under `frontend/src/` unless marked `backend/`.

## Sign-up ([pages/SignUp.tsx](../frontend/src/pages/SignUp.tsx))

The username rules live in [lib/auth/username.ts](../frontend/src/lib/auth/username.ts), shared with the profile editor.

| Row | Rule | Message | Test |
|---|---|---|---|
| S1 | Username is 3-20 characters | Usernames must be 3-20 characters long. | `lib/auth/username.test.ts` U1; `pages/SignUp.test.tsx` S1 |
| S2 | Letters, numbers, underscores only | Usernames can only use letters, numbers and underscores: no spaces or symbols. | `username.test.ts` U2; `SignUp.test.tsx` S2 |
| S3 | No profanity | Dialog: "*name* can't be used. Usernames are shown publicly, so please choose one without profanity…" | `username.test.ts` U3; `SignUp.test.tsx` (profane username) |
| S4 | Username not taken | That username is already taken. Please choose another. | `SignUp.test.tsx` S4; `lib/auth/account.test.ts` (taken) |
| S5 | Email entered | Enter your email address. | `SignUp.test.tsx` S5 |
| S6 | Password at least 6 characters | Passwords must be at least 6 characters. | `SignUp.test.tsx` S6 |
| S7 | Firebase refuses the account | That email address is not valid. / An account already exists for that email. / Could not reach Firebase. Check your connection. | `SignUp.test.tsx` S7 |

## Sign-in ([pages/Login.tsx](../frontend/src/pages/Login.tsx))

| Row | Rule | Message | Test |
|---|---|---|---|
| L1 | Email and password entered | Enter your email and password. | `pages/Login.test.tsx` L1 |
| L2 | Correct credentials | Incorrect email or password. / That email address is not valid. | `Login.test.tsx` L2 |
| L3 | Email entered before a reset | Enter your email address first. | `Login.test.tsx` L3 |
| L4 | Reset email sent (confirmation) | Password reset email sent. | `Login.test.tsx` L4 |
| L5 | Account not banned (#3) | This account has been banned for breaking the community rules… | `Login.test.tsx` L5; `lib/auth/account.test.ts` |
| L6 | Rate limit or network | Too many attempts. Try again in a few minutes. / Could not reach Firebase. Check your connection. | `Login.test.tsx` L6 |
| L7 | Google window closed | The sign-in window was closed before finishing. | `Login.test.tsx` (Google) |

## Edit profile ([pages/user-profiles/EditProfile.tsx](../frontend/src/pages/user-profiles/EditProfile.tsx))

| Row | Rule | Message | Test |
|---|---|---|---|
| P1 | Username is 3-20 characters | Same as S1 | `lib/profile/userProfile.test.ts` P1 |
| P2 | Letters, numbers, underscores only | Same as S2 | `userProfile.test.ts` P2 |
| P3 | No profanity | That username is not allowed. Usernames are public, so please choose one without profanity. | `userProfile.test.ts` P3 |
| P4 | Username not taken | Same as S4 | `userProfile.test.ts` P4 |
| P5 | An unchanged username is not re-checked | *(no message: saving the bio etc. succeeds)* | `userProfile.test.ts` (unchanged username). The field now starts from the username, not the display name. Before, a display name with a space failed P2 on every save. That part is checked by hand: open Edit Profile, change only the bio, save. |
| P6 | Image is JPG, PNG, SVG or WebP | Uploaded images must be a JPG, PNG, SVG, or WebP file. | `userProfile.test.ts` P6 (SVG was wrongly rejected before) |
| P7 | Image under 5 MB | Uploaded images must be smaller than 5 MB. | `userProfile.test.ts` P7 |

## Communities ([lib/communities/communityManagement.ts](../frontend/src/lib/communities/communityManagement.ts), [backend/app/routers/communities.py](../backend/app/routers/communities.py))

C1-C4 are checked in the browser before the request, so each has its own message. The API enforces them again and owns C5-C6.

| Row | Rule | Message | Test |
|---|---|---|---|
| C1 | Icon chosen | Choose an icon for your community. | `lib/communities/communityManagement.test.ts` C1 |
| C2 | Name entered | Give your community a name. | `communityManagement.test.ts` C2 |
| C3 | Name 3-40 characters | Community names must be 3-40 characters long. | `communityManagement.test.ts` C3 |
| C4 | Description entered | Add a short description of your community. (Said "name" before) | `communityManagement.test.ts` C4 |
| C5 | Name not taken | A community with that name already exists (from the API) | `communityManagement.test.ts` C5 |
| C6 | Public profile to join | A public profile is required to join (from the API) | `communityManagement.test.ts` C6; `backend/tests/test_community_permissions.py` |
| C7 | Not restricted (#3) | An admin has restricted your account from social features… | `tests/rules/moderation.test.ts`; `components/CreateCommunityAnnouncement.test.tsx` N3 |
| N1 | Announcement title entered | Announcement title cannot be empty… | `components/CreateCommunityAnnouncement.test.tsx` N1 |
| N2 | Announcement body entered | Announcement body cannot be empty… | `CreateCommunityAnnouncement.test.tsx` N2 |
| N3 | Not restricted (#3) | Same as C7 | `CreateCommunityAnnouncement.test.tsx` N3 |

## Reporting a player (#87, [components/ReportUserButton.tsx](../frontend/src/components/ReportUserButton.tsx))

| Row | Rule | Message | Test |
|---|---|---|---|
| R1 | Reason chosen | Choose a reason for your report. | `components/ReportUserButton.test.tsx` |
| R2 | Details for "Other" | Please describe the problem when you choose Other. | `ReportUserButton.test.tsx`; `backend/tests/test_reports.py` |
| R3 | Not yourself | You can't report yourself. | `ReportUserButton.test.tsx`; `backend/tests/test_reports.py` |
| R4 | No duplicate open report | You already reported this player. An admin will review it soon. | `ReportUserButton.test.tsx`; `backend/tests/test_reports.py` |
| R5 | Player exists | That player could not be found. | `ReportUserButton.test.tsx`; `backend/tests/test_reports.py` |
| R6 | Details at most 500 characters | Your report couldn't be sent. Check the reason and details, then try again. | `ReportUserButton.test.tsx` |

## Moderation (#3, [pages/AdminDashboard.tsx](../frontend/src/pages/AdminDashboard.tsx))

| Row | Rule | Message | Test |
|---|---|---|---|
| M1 | Not yourself | You can't moderate your own account. | `backend/tests/test_admin.py` |
| M2 | Staff can't be restricted or banned | Admins and moderators can't be restricted or banned. | `backend/tests/test_admin.py`; `pages/AdminDashboard.test.tsx` |
| M3 | Not already in that state | That player is already banned. (etc.) | `backend/tests/test_admin.py`; `AdminDashboard.test.tsx` |
| M4 | Report still open | That report has already been closed. | `backend/tests/test_admin.py` |
| M5 | Queue loads | The moderation queue couldn't be loaded. Please try again. (with Retry) | `AdminDashboard.test.tsx` |

## Scenario editor ([pages/scenario_editor/EditorPanel.tsx](../frontend/src/pages/scenario_editor/EditorPanel.tsx))

| Row | Rule | Message | Test |
|---|---|---|---|
| E1 | Title entered | Give the scenario a title to enable saving. | `pages/ScenarioEditor.test.tsx` |
| E2 | Save succeeds | The save's own error, or a general message (G rows) | `pages/scenario_editor/EditorPanel.test.tsx` (failed save) |
| E3 | Restricted players can't publish (#3) | Your account is restricted, so you can't publish scenarios right now. | `EditorPanel.test.tsx` (restricted account) |
| E4 | Someone else saved first | Conflict warning, with options to reload or save a copy | `EditorPanel.test.tsx` (conflicts and recovery) |

## Playlists and sharing

| Row | Rule | Message | Test |
|---|---|---|---|
| PL1 | Name entered | Give your playlist a name. / A playlist needs a name. | `pages/Playlists.test.tsx`; `pages/PlaylistDetail.test.tsx` |
| PL2 | Name at most 60 characters | Input stops at 60; the API says "Name must be at most 60 characters." | `backend/tests/test_validation_errors.py` |
| PL3 | Scenario not already in the playlist | The API's 409 sentence | `components/AddToPlaylist.test.tsx` |
| SS1 | Friend picked before sending a score | Send stays disabled; "no friends" is explained | `components/ShareScore.test.tsx` |

## Every API form

| Row | Rule | Message | Test |
|---|---|---|---|
| A1 | Pydantic rejects a field | One sentence naming the field and the limit, e.g. "Description must be at most 500 characters." / "Target uid is required." | `backend/tests/test_validation_errors.py`; `lib/api.test.ts` A1 |
| A2 | Anything else without a sentence | Some of the information you sent isn't valid. Check it and try again. / Something went wrong. Please try again. | `lib/api.test.ts` A2 |
| A3 | Server down | The server is unavailable. Please try again. | `lib/api.test.ts` |
| A4 | Server unreachable | Could not reach the server. Please try again. | `lib/api.test.ts` |

## Failed requests: general messages ([lib/errors.ts](../frontend/src/lib/errors.ts))

| Row | Situation | Message | Test |
|---|---|---|---|
| G1 | Offline | You appear to be offline. Check your connection and try again. | `lib/errors.test.ts` G1; `CreateCommunityAnnouncement.test.tsx` G1 |
| G2 | Firestore refuses the write | You don't have permission to do that. Try signing out and back in if this seems wrong. | `errors.test.ts` G2 |
| G3 | Firebase server trouble | Something went wrong on our end. Please try again in a moment. | `errors.test.ts` G3 |
| G4 | An API error | The API's own sentence | `errors.test.ts` G4 |
| G5 | One of our errors / a bug | Our sentence / the action's fallback ("Unable to join community.") | `errors.test.ts` G5 |
