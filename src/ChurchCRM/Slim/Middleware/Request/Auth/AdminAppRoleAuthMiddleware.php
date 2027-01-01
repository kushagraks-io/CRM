<?php

namespace ChurchCRM\Slim\Middleware\Request\Auth;

use ChurchCRM\Authorization\AuthorizationService;
use ChurchCRM\Slim\SlimUtils;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface as Request;
use Psr\Http\Server\RequestHandlerInterface;

/**
 * The gate of the whole /admin app. Administrators pass everywhere. Finance settings also open to
 * whoever may change them, the people exports to export.people, the email log to communication.log.read,
 * the Group Member Roles Editor to groups.roles.manage, and the Group Types Editor to groups.settings.manage,
 * by exact path, so a new page is administrators-only until it is listed here.
 */
class AdminAppRoleAuthMiddleware extends AdminRoleAuthMiddleware
{
    private const array FINANCE_PATHS = [
        '/finance',
        '/finance/pledge-reminders',
        '/finance/zero-givers',
        '/finance/options',
        '/finance/quickbooks',
        '/api/finance/quickbooks',
        '/import/finance',
        '/system/report-settings',
        '/api/system/letterhead',
        '/api/system/tax-signature',
        '/api/system/tax-signature/image',
    ];

    /** Path => the one permission that opens it. */
    private const array PERMISSION_PATHS = [
        '/export/csv' => 'export.people',
        '/api/database/people/export/chmeetings' => 'export.people',
        '/email/log' => 'communication.log.read',
    ];

    /** An option list, one option, or that option's reorder or default action. */
    private const string OPTIONS_PATH = '#^/api/options/(\d+)(?:/\d+(?:/(?:reorder|default))?)?\z#';

    public const array FINANCE_SETTINGS = [
        'sReminder1',
        'sReminderSigner',
        'sReminderNoPledge',
        'sReminderNoPayments',
        'sZeroGivers',
        'sZeroGivers2',
        'sZeroGivers3',
        'iFYMonth',
        'iMaxTaxYears',
        'sDepositSlipType',
        'bDisplayBillCounts',
        'bUseScannedChecks',
        'bRequireCheckNumber',
        'bEnableNonDeductible',
        'bUseDonationEnvelopes',
        'bPersonEnvelopeNumbers',
        'bFinanceShowGivenBy',
    ];

    private bool $financeSettingsRequest = false;

    private ?string $pathPermission = null;

    public function process(Request $request, RequestHandlerInterface $handler): ResponseInterface
    {
        // Decoded the way the router decodes it, so both read the same path.
        $path = rawurldecode($request->getUri()->getPath());
        $basePath = SlimUtils::getBasePath('/admin');
        $this->financeSettingsRequest = self::isFinanceSettingsPath($path, $basePath);
        $this->pathPermission = self::permissionForPath($path, $basePath, $request->getMethod(), $request->getQueryParams());

        return parent::process($request, $handler);
    }

    /**
     * @param array<string, mixed> $query
     */
    public static function permissionForPath(string $path, string $basePath, string $method = 'GET', array $query = []): ?string
    {
        if (!str_starts_with($path, $basePath . '/')) {
            return null;
        }
        $path = substr($path, strlen($basePath));
        if (preg_match(self::OPTIONS_PATH, $path, $match) === 1) {
            // List 3 is group types. Setting a group's default role stays with groups.roles.manage.
            if ($match[1] === '3' && !str_ends_with($path, '/default')) {
                return 'groups.settings.manage';
            }
            if (in_array(strtoupper($method), ['POST', 'PATCH', 'DELETE'], true)) {
                return 'groups.roles.manage';
            }
        }
        if ($path === '/system/options') {
            $mode = $query['mode'] ?? null;

            return match ($mode) {
                'grproles' => 'groups.roles.manage',
                'grptypes' => 'groups.settings.manage',
                default => null,
            };
        }

        return self::PERMISSION_PATHS[$path] ?? null;
    }

    public static function isFinanceSettingsPath(string $path, string $basePath): bool
    {
        if (!str_starts_with($path, $basePath . '/')) {
            return false;
        }
        $path = substr($path, strlen($basePath));
        if (preg_match('#^/api/system/config/([A-Za-z0-9]+)/?\z#', $path, $match) === 1) {
            return in_array($match[1], self::FINANCE_SETTINGS, true);
        }

        return in_array($path, self::FINANCE_PATHS, true)
            || preg_match('#^/import/finance/summary/[a-f0-9]{32}\z#', $path) === 1;
    }

    protected function hasRole(): bool
    {
        if ($this->pathPermission !== null) {
            return (new AuthorizationService())->can($this->user, $this->pathPermission);
        }

        return parent::hasRole() || ($this->financeSettingsRequest && $this->user->isManageFinanceSettingsEnabled());
    }

    protected function noRoleMessage(): string
    {
        return $this->pathPermission === null ? parent::noRoleMessage() : gettext('Access Denied');
    }

    protected function getRoleName(): string
    {
        return $this->pathPermission ?? parent::getRoleName();
    }
}
