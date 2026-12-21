import { lazy } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { Layout } from './components/layout/Layout';
import { ToastProvider } from './components/ui/Toast';
import { SessionProvider } from './state/session';

const Home = lazy(() => import('./pages/Home'));
const Watch = lazy(() => import('./pages/Watch'));
const Challenge = lazy(() => import('./pages/Challenge'));
const Game = lazy(() => import('./pages/Game'));
const Analysis = lazy(() => import('./pages/Analysis'));
const Puzzles = lazy(() => import('./pages/Puzzles'));
const LearnIndex = lazy(() => import('./pages/learn/LearnIndex'));
const Rules = lazy(() => import('./pages/learn/Rules'));
const Tutorial = lazy(() => import('./pages/learn/Tutorial'));
const Faq = lazy(() => import('./pages/learn/Faq'));
const About = lazy(() => import('./pages/learn/About'));
const Privacy = lazy(() => import('./pages/Privacy'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Login = lazy(() => import('./pages/Login'));
const Signup = lazy(() => import('./pages/Signup'));
const SignupFinish = lazy(() => import('./pages/SignupFinish'));
const Profile = lazy(() => import('./pages/Profile'));
const Friends = lazy(() => import('./pages/Friends'));
const Leaderboard = lazy(() => import('./pages/Leaderboard'));
const Settings = lazy(() => import('./pages/Settings'));
const NotFound = lazy(() => import('./pages/NotFound'));

/**
 * Routes. Page components live in pages/; each feature area's internal
 * components live in features/<area>/.
 */
const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/watch', element: <Watch /> },
      { path: '/challenge/:id', element: <Challenge /> },
      { path: '/game/:id', element: <Game /> },
      { path: '/analysis', element: <Analysis /> },
      { path: '/analysis/:gameId', element: <Analysis /> },
      { path: '/puzzles', element: <Puzzles /> },
      { path: '/puzzles/:id', element: <Puzzles /> },
      { path: '/learn', element: <LearnIndex /> },
      { path: '/learn/rules', element: <Rules /> },
      { path: '/learn/tutorial', element: <Tutorial /> },
      { path: '/learn/tutorial/:lesson', element: <Tutorial /> },
      { path: '/learn/faq', element: <Faq /> },
      { path: '/about', element: <About /> },
      { path: '/privacy', element: <Privacy /> },
      { path: '/login', element: <Login /> },
      { path: '/signup', element: <Signup /> },
      { path: '/signup/finish', element: <SignupFinish /> },
      { path: '/verify-email', element: <VerifyEmail /> },
      { path: '/reset-password', element: <ResetPassword /> },
      { path: '/@/:username', element: <Profile /> },
      { path: '/friends', element: <Friends /> },
      { path: '/leaderboard', element: <Leaderboard /> },
      { path: '/settings', element: <Settings /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

export default function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </SessionProvider>
  );
}
