<?php

namespace App\Models;

use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Model;

class LoginHistory extends Model
{
    public const RESET_HOUR = 8;

    public const SESSION_RECORDED_KEY = 'login_history_recorded';

    public $timestamps = false;

    protected $fillable = ['user_id', 'login_date'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /**
     * 毎日 8:00 切替（config('app.timezone') 基準）での活動日を返す。
     * 例: 2026-12-09 07:59 -> 2026-12-08 / 2026-12-09 08:00 -> 2026-12-09
     */
    public static function activityDate(?CarbonInterface $now = null): CarbonImmutable
    {
        $moment = $now
            ? CarbonImmutable::instance($now)
            : CarbonImmutable::now();

        return $moment
            ->setTimezone(config('app.timezone'))
            ->subHours(self::RESET_HOUR)
            ->startOfDay();
    }

    public static function recordForUser(int $userId, ?CarbonInterface $now = null): string
    {
        $loginDate = self::activityDate($now)->toDateString();

        self::query()->insertOrIgnore([
            'user_id' => $userId,
            'login_date' => $loginDate,
        ]);

        return $loginDate;
    }

    public static function sessionSignature(int $userId, string $loginDate): string
    {
        return $userId.':'.$loginDate;
    }
}
