<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ModelProblem;
use OCA\Scribe\Service\ModelService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Http\UnauthorizedException;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUserSession;
use Psr\Log\LoggerInterface;

/**
 * REST API controller for model management
 *
 * Provides endpoints for:
 * - Reading the download status of a model
 * - Downloading models from HuggingFace
 * - Serving model files to transcription workers
 */
class ModelController extends Controller {
	public function __construct(
		IRequest $request,
		private ModelService $modelService,
		private IUserSession $userSession,
		private IURLGenerator $urlGenerator,
		private LoggerInterface $logger,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	/**
	 * Get status of a specific model
	 *
	 * Query parameters:
	 * - id: Model identifier (e.g., 'Xenova/whisper-base')
	 *
	 * @NoAdminRequired
	 * @NoCSRFRequired
	 * @return DataResponse JSON response with model status
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function status(): DataResponse {
		// Verify user is authenticated
		if (!$this->userSession->isLoggedIn()) {
			return new DataResponse([
				'status' => 'error',
				'message' => 'Authentication required'
			], 401);
		}

		// Get model ID from query parameter
		$id = $this->request->getParam('id');

		// Validate model ID (prevent null bytes and path traversal)
		if (empty($id) || str_contains($id, '..') || str_contains($id, "\0")) {
			return new DataResponse([
				'status' => 'error',
				'message' => 'Invalid model ID',
			], 400);
		}

		try {
			$status = $this->modelService->getModelStatus($id);

			return new DataResponse([
				'status' => 'success',
				'data' => $status,
			]);
		} catch (\InvalidArgumentException $e) {
			return new DataResponse([
				'status' => 'error',
				'message' => $e->getMessage(),
			], 400);
		} catch (\Exception $e) {
			$this->logger->error('[Scribe] Failed to get model status', [
				'modelId' => $id,
				'error' => $e->getMessage(),
			]);

			return new DataResponse([
				'status' => 'error',
				'message' => 'Failed to retrieve model status',
			], 500);
		}
	}

	/**
	 * Start model download
	 *
	 * Query parameters:
	 * - id: Model identifier (e.g., 'Xenova/whisper-base')
	 *
	 * Admin only, CSRF-protected (Nextcloud defaults).
	 *
	 * @return DataResponse JSON response with download status
	 */
	public function download(): DataResponse {
		// Verify user is authenticated
		if (!$this->userSession->isLoggedIn()) {
			return new DataResponse([
				'status' => 'error',
				'message' => 'Authentication required'
			], 401);
		}

		// Get model ID from query parameter
		$id = $this->request->getParam('id');

		// Validate model ID (prevent null bytes and path traversal)
		if (empty($id) || str_contains($id, '..') || str_contains($id, "\0")) {
			return new DataResponse([
				'status' => 'error',
				'message' => 'Invalid model ID',
			], 400);
		}

		try {
			// Note: This is a simple synchronous implementation
			// For production with large models, consider implementing:
			// - Server-Sent Events (SSE) for real-time progress
			// - Background jobs with queued status polling
			$this->modelService->downloadModel($id, function ($progress) {
				$this->logger->debug('[Scribe] Download progress', [
					'progress' => $progress,
				]);
			});

			$this->logger->info('[Scribe] Model download completed', [
				'modelId' => $id,
			]);

			return new DataResponse([
				'status' => 'success',
				'message' => 'Model downloaded successfully',
			]);
		} catch (\InvalidArgumentException $e) {
			return new DataResponse([
				'status' => 'error',
				'message' => $e->getMessage(),
			], 400);
		} catch (ModelProblem $e) {
			// ModelService has written it into the log
			return new DataResponse([
				'status' => 'error',
				'message' => 'Download failed: ' . $e->getMessage(),
				'reason' => $e->reason,
				'needed' => $e->needed,
				'free' => $e->free,
			], ['space' => 507, 'loading' => 409][$e->reason] ?? 500);
		} catch (\RuntimeException $e) {
			$this->logger->error('[Scribe] Model download failed', [
				'modelId' => $id,
				'error' => $e->getMessage(),
			]);

			return new DataResponse([
				'status' => 'error',
				'message' => 'Download failed: ' . $e->getMessage(),
			], 500);
		} catch (\Exception $e) {
			$this->logger->error('[Scribe] Unexpected error during download', [
				'modelId' => $id,
				'error' => $e->getMessage(),
			]);

			return new DataResponse([
				'status' => 'error',
				'message' => 'An unexpected error occurred',
			], 500);
		}
	}

	/** Admin only, CSRF-protected (Nextcloud defaults) */
	public function remove(): DataResponse {
		try {
			$this->modelService->removeModel((string)$this->request->getParam('id'));
			return new DataResponse(['status' => 'success']);
		} catch (\InvalidArgumentException $e) {
			return new DataResponse(['status' => 'error', 'message' => $e->getMessage()], 400);
		} catch (ModelProblem $e) {
			return new DataResponse(['status' => 'error', 'reason' => $e->reason], 409);
		}
	}

	/**
	 * Serve a model file for worker requests (query parameter version)
	 *
	 * CRITICAL: This endpoint must have CORS headers to allow workers
	 * to fetch model files from the same origin
	 *
	 * Query parameters:
	 * - id: Model identifier (e.g., 'Xenova/whisper-base')
	 * - filename: The file to serve (e.g., 'model.onnx')
	 *
	 * @NoAdminRequired
	 * @NoCSRFRequired
	 * @return Response File content, or 404 if the model is not (completely) downloaded
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function serveFile(): Response {
		// Validate model ID
		// Get parameters from query string
		$id = $this->request->getParam('id');
		$filename = $this->request->getParam('filename');
		if (!is_string($id) || $id === '' || str_contains($id, '..') || str_contains($id, "\0")) {
			return new DataResponse(['error' => 'Invalid model ID'], 400);
		}

		// Validate filename (prevent null bytes and path traversal)
		if (!is_string($filename) || $filename === '' || str_contains($filename, '..') || str_contains($filename, "\0")) {
			return new DataResponse(['error' => 'Invalid filename'], 400);
		}

		try {
			$response = $this->modelService->serveModelFile($id, $filename);

			// CRITICAL: Add CORS headers for worker requests
			// NOTE: Using dynamic origin from Nextcloud URL generator (intentionally same-origin)
			// This is safe because the origin is generated from the Nextcloud instance itself,
			// not from user input. Workers run in the same origin as the Nextcloud app.
			$response->addHeader('Access-Control-Allow-Origin', $this->urlGenerator->getAbsoluteURL('/'));
			$response->addHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
			$response->addHeader('Access-Control-Allow-Headers', 'Content-Type');
			$response->addHeader('Access-Control-Max-Age', '86400'); // 24 hours

			return $response;
		} catch (\InvalidArgumentException $e) {
			$this->logger->warning('[Scribe] Invalid file request', [
				'modelId' => $id,
				'filename' => $filename,
				'error' => $e->getMessage(),
			]);

			return new DataResponse(['error' => 'Invalid file request'], 400);
		} catch (\RuntimeException $e) {
			$this->logger->warning('[Scribe] Model file not available', [
				'modelId' => $id,
				'filename' => $filename,
				'error' => $e->getMessage(),
			]);

			return new DataResponse(['error' => 'Model file not available'], 404);
		} catch (\Exception $e) {
			$this->logger->error('[Scribe] Failed to serve model file', [
				'modelId' => $id,
				'filename' => $filename,
				'error' => $e->getMessage(),
			]);

			throw $e;
		}
	}
}
