import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "./hooks";
import { authApi } from "../features/auth/authApi";
import {
  authRequestFailed,
  logoutFinished,
  logoutStarted,
  restoreSessionStarted,
  restoreSessionSucceeded,
  sessionExpired,
} from "../features/auth/authSlice";
import { clearReports } from "../features/reports/reportSlice";
import { getApiErrorMessage } from "../shared/api/client";
import AuthenticationPage from "../features/auth/AuthenticationPage";
import ReportPage from "../features/reports/ReportPage";

export default function App() {
  const dispatch = useAppDispatch();
  const authStatus = useAppSelector((state) => state.auth.status);
  const user = useAppSelector((state) => state.auth.user);

  useEffect(() => {
    let active = true;
    dispatch(restoreSessionStarted());
    authApi
      .getSession()
      .then((session) => {
        if (active) {
          dispatch(restoreSessionSucceeded(session));
        }
      })
      .catch((error: unknown) => {
        if (active) {
          dispatch(
            authRequestFailed(
              getApiErrorMessage(error, "Could not check your sign-in session."),
            ),
          );
        }
      });

    return () => {
      active = false;
    };
  }, [dispatch]);

  useEffect(() => {
    const handleExpiredSession = () => {
      dispatch(sessionExpired());
      dispatch(clearReports());
    };
    window.addEventListener("auth:expired", handleExpiredSession);
    return () => {
      window.removeEventListener("auth:expired", handleExpiredSession);
    };
  }, [dispatch]);

  async function handleLogout() {
    dispatch(logoutStarted());
    try {
      await authApi.logout();
    } catch (error) {
      dispatch(
        authRequestFailed(
          getApiErrorMessage(error, "Could not confirm logout with Dexter."),
        ),
      );
    } finally {
      dispatch(logoutFinished());
      dispatch(clearReports());
    }
  }

  if (authStatus === "checking") {
    return (
      <main className="app-shell app-shell--centered">
        <p className="loading-message">Checking your sign-in session…</p>
      </main>
    );
  }

  if (authStatus !== "authenticated" || !user) {
    return <AuthenticationPage />;
  }

  return <ReportPage user={user} onLogout={handleLogout} />;
}
