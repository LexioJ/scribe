<?php
declare(strict_types=1);
namespace OCA\Scribe\Middleware;

use OCA\Scribe\Service\Failure;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Middleware;
use OCP\IRequest;
use Psr\Log\LoggerInterface;

/** Whatever fails in a controller of Scribe gets into the log without what was said, see Failure. */
class FailureMiddleware extends Middleware {
    /** What Nextcloud answers itself, also if it only notices while it calls the method */
    private const OWN = ['OC\AppFramework\\', 'OCP\AppFramework\Http\\', 'OC\Authentication\\', 'OC\Security\\', 'OC\User\\'];

    private bool $hasBegun = false;

    public function __construct(
        private IRequest $request,
        private LoggerInterface $logger,
    ) {}

    /** Everything that Nextcloud checks comes before the middleware of an app: account, role, token, how often */
    public function beforeController($controller, $methodName) {
        $this->hasBegun = true;
    }

    public function afterException($controller, $methodName, #[\SensitiveParameter] \Exception $exception) {
        if (!$this->hasBegun || array_filter(self::OWN, fn (string $place): bool => str_starts_with(get_class($exception), $place))) {
            throw $exception;
        }
        $message = sprintf('[Scribe] %s::%s failed. %s', basename(strtr(get_class($controller), '\\', '/')), $methodName, Failure::describe($exception));
        if (stripos($this->request->getHeader('Accept'), 'html') !== false) {
            // A page: Nextcloud shows its own one for errors, and writes this into the log
            throw new \RuntimeException($message);
        }
        $this->logger->error($message);
        return new JSONResponse([], 500);
    }
}
