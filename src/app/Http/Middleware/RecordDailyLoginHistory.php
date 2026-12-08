<?php

namespace App\Http\Middleware;

use App\Models\LoginHistory;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

class RecordDailyLoginHistory
{
    /**
     * ログイン状態を維持したまま日次リセット（毎日 8:00）を跨いだ場合でも、
     * 認証済みアクセス時に当日のログイン履歴を記録する。
     */
    public function handle(Request $request, Closure $next): Response
    {
        $userId = Auth::guard('web')->id();

        if ($userId !== null && ! $request->routeIs('logout')) {
            $activityDate = LoginHistory::activityDate()->toDateString();
            $signature = LoginHistory::sessionSignature((int) $userId, $activityDate);

            if (! $request->hasSession() || $request->session()->get(LoginHistory::SESSION_RECORDED_KEY) !== $signature) {
                LoginHistory::recordForUser((int) $userId);

                if ($request->hasSession()) {
                    $request->session()->put(LoginHistory::SESSION_RECORDED_KEY, $signature);
                }
            }
        }

        return $next($request);
    }
}
