<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\AppFramework\Http\FileDisplayResponse;
use OCP\Files\IAppData;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use Psr\Log\LoggerInterface;
use InvalidArgumentException;
use RuntimeException;

/**
 * Service for managing local Transformers.js models
 *
 * Handles downloading, storing, and serving Transformers.js model files
 * to avoid timeout issues when loading models directly from HuggingFace.
 */
class ModelService {
	/** The model that runs in the browser */
	public const WHISPER = 'Xenova/whisper-base';

	/** Lists exactly the files Transformers.js requests */
	private const MODELS = [
		self::WHISPER => [
			'id' => self::WHISPER,
			'name' => 'Whisper Base (Xenova)',
			'description' => 'Balanced model, ~80MB',
			'files' => [
				'onnx/decoder_model_merged_quantized.onnx',
				'onnx/encoder_model_quantized.onnx',
				'tokenizer.json',
				'config.json',
				'tokenizer_config.json',
				'generation_config.json',
				'preprocessor_config.json',
			],
			// One fixed version: browsers run what is in these files, so nobody may exchange them later
			'revision' => '64da57285918e20ea79ea5c88eed7197933abaa8',
			'sha256' => [
				'onnx/decoder_model_merged_quantized.onnx' => 'a6beb6baabb66f00b6a686d828c95ffca6146d51900cbad0266cad38f64cf861',
				'onnx/encoder_model_quantized.onnx' => '3e345e977b55620a37c0c2b2af0644e019afdfad562dcf71eb929bb7274285f9',
				'tokenizer.json' => '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
				'config.json' => 'd1d347fdb422e6347c2f843a90d375aa67ea3f4b3e20d2c3075f9a9f6243685b',
				'tokenizer_config.json' => '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
				'generation_config.json' => '3bba359e33fdd6dc1c10f71846a477d339b0242f462f70ea1dd73274caa38d05',
				'preprocessor_config.json' => 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
			],
			'size' => 80000000,
		],
	];

	private const HUGGINGFACE_BASE_URL = 'https://huggingface.co';
	private const MODELS_FOLDER = 'models';
	private const DOWNLOAD_TIMEOUT = 3600; // 1 hour for large models
	private const CONNECT_TIMEOUT = 30; // 30 seconds to establish connection

	public function __construct(
		private IAppData $appData,
		private LoggerInterface $logger
	) {}

	/**
	 * Get the download status of a specific model
	 *
	 * @param string $modelId The model identifier (e.g., 'Xenova/whisper-base')
	 * @return array Status information with keys: status, files_present, files_total
	 *               Status can be: 'available', 'partial', 'not_downloaded', 'error'
	 * @throws InvalidArgumentException If model ID is not in manifest
	 */
	public function getModelStatus(string $modelId): array {
		if (!isset(self::MODELS[$modelId])) {
			$this->logger->warning('[Scribe] Invalid model ID requested', ['modelId' => $modelId]);
			throw new InvalidArgumentException("Invalid model ID: {$modelId}");
		}

		try {
			$modelsFolder = $this->getModelsFolder();
			$folderName = $this->modelIdToFolderName($modelId);

			try {
				$folder = $modelsFolder->getFolder($folderName);
			} catch (NotFoundException $e) {
				return [
					'status' => 'not_downloaded',
					'files_present' => 0,
					'files_total' => count(self::MODELS[$modelId]['files']),
				];
			}

			$requiredFiles = self::MODELS[$modelId]['files'];
			$presentFiles = [];

			foreach ($requiredFiles as $file) {
				try {
					// Handle subdirectories in filename (e.g., 'onnx/model.onnx')
					if (strpos($file, '/') !== false) {
						$dirPath = dirname($file);
						$fileName = basename($file);
						$subfolder = $folder->getFolder($dirPath);
						$fileNode = $subfolder->getFile($fileName);
					} else {
						$fileNode = $folder->getFile($file);
					}
					// Only count if file has content
					if ($fileNode->getSize() > 0) {
						$presentFiles[] = $file;
					}
				} catch (NotFoundException $e) {
					// File doesn't exist
				}
			}

			if (count($presentFiles) === count($requiredFiles)) {
				return [
					'status' => 'available',
					'files_present' => count($presentFiles),
					'files_total' => count($requiredFiles),
				];
			}

			if (count($presentFiles) > 0) {
				$this->logger->info('[Scribe] Model partially downloaded', [
					'modelId' => $modelId,
					'present' => count($presentFiles),
					'missing' => count($requiredFiles) - count($presentFiles),
				]);
				return [
					'status' => 'partial',
					'files_present' => count($presentFiles),
					'files_total' => count($requiredFiles),
				];
			}

			return [
				'status' => 'not_downloaded',
				'files_present' => 0,
				'files_total' => count($requiredFiles),
			];
		} catch (NotPermittedException $e) {
			$this->logger->error('[Scribe] Permission denied checking model status', [
				'modelId' => $modelId,
				'exception' => $e->getMessage(),
			]);
			return [
				'status' => 'error',
				'error' => $e->getMessage(),
				'files_present' => 0,
				'files_total' => count(self::MODELS[$modelId]['files']),
			];
		} catch (\Exception $e) {
			$this->logger->error('[Scribe] Error checking model status', [
				'modelId' => $modelId,
				'exception' => $e->getMessage(),
			]);
			return [
				'status' => 'error',
				'error' => $e->getMessage(),
				'files_present' => 0,
				'files_total' => count(self::MODELS[$modelId]['files']),
			];
		}
	}

	/**
	 * Download a model from HuggingFace
	 *
	 * @param string $modelId The model identifier
	 * @param callable|null $progress Optional callback with signature: function(array $status)
	 *                               Status array: ['status' => 'downloading', 'file' => $filename, 'progress' => 0-100]
	 * @throws InvalidArgumentException If model ID is invalid
	 * @throws RuntimeException If download fails
	 */
	public function downloadModel(string $modelId, ?callable $progress = null): void {
		if (!isset(self::MODELS[$modelId])) {
			throw new InvalidArgumentException(
				sprintf('Invalid model ID "%s". Valid options: %s',
					$modelId,
					implode(', ', array_keys(self::MODELS))
				)
			);
		}

		$metadata = self::MODELS[$modelId];
		$folderName = $this->modelIdToFolderName($modelId);

		try {
			$modelsFolder = $this->getModelsFolder();

			// Create model folder if it doesn't exist
			try {
				$folder = $modelsFolder->getFolder($folderName);
			} catch (NotFoundException $e) {
				$folder = $modelsFolder->newFolder($folderName);
			}

			// Download each file
			$totalFiles = count($metadata['files']);
			$currentFileIndex = 0;

			foreach ($metadata['files'] as $filename) {
				$currentFileIndex++;

				$url = $this->buildHuggingFaceUrl($modelId, $metadata['revision'], $filename);
				$this->logger->info('[Scribe] Downloading model file', [
					'modelId' => $modelId,
					'file' => $filename,
					'url' => $url,
				]);

				// Keep a file that is there already and unchanged
				try {
					// Handle subdirectories in filename (e.g., 'onnx/model.onnx')
					if (strpos($filename, '/') !== false) {
						$dirPath = dirname($filename);
						$fileName = basename($filename);
						$subfolder = $folder->getFolder($dirPath);
						$existingFile = $subfolder->getFile($fileName);
					} else {
						$existingFile = $folder->getFile($filename);
					}
					$fileSize = $existingFile->getSize();

					if (hash('sha256', $existingFile->getContent()) === $metadata['sha256'][$filename]) {
						$this->logger->info('[Scribe] File already exists, skipping', [
							'modelId' => $modelId,
							'file' => $filename,
							'size' => $fileSize,
						]);
						if ($progress !== null) {
							$progress([
								'status' => 'downloading',
								'file' => $filename,
								'progress' => ($currentFileIndex / $totalFiles) * 100,
								'skipped' => true,
							]);
						}
						continue;
					}
				} catch (NotFoundException $e) {
					// File doesn't exist, proceed with download
				}

				// Download file content with progress tracking
				$content = $this->downloadFile($url, $progress !== null ? function ($fileProgress) use ($progress, $filename, $currentFileIndex, $totalFiles) {
					// Report progress with file information
					$progress([
						'status' => 'downloading',
						'file' => $filename,
						'progress' => ($currentFileIndex + $fileProgress / 100 - 1) / $totalFiles * 100,
					]);
				} : null);

				if (hash('sha256', $content) !== $metadata['sha256'][$filename]) {
					throw new RuntimeException(sprintf('%s is not the expected file', $filename));
				}

				// Write file to storage
				$fileSize = strlen($content);

				// Handle subdirectories in filename (e.g., 'onnx/model.onnx')
				$pathParts = pathinfo($filename);
				if (strpos($filename, '/') !== false) {
					$dirPath = dirname($filename);
					try {
						$subfolder = $folder->getFolder($dirPath);
					} catch (NotFoundException $e) {
						// Create subdirectory if it doesn't exist
						$subfolder = $folder->newFolder($dirPath);
					}
					$targetFolder = $subfolder;
					$fileName = basename($filename);
				} else {
					$targetFolder = $folder;
					$fileName = $filename;
				}

				try {
					$file = $targetFolder->getFile($fileName);
					$file->putContent($content);
				} catch (NotFoundException $e) {
					$file = $targetFolder->newFile($fileName);
					$file->putContent($content);
				}

				$this->logger->info('[Scribe] Downloaded model file', [
					'modelId' => $modelId,
					'file' => $filename,
					'size' => $fileSize,
				]);
			}

			// Final progress update
			if ($progress !== null) {
				$progress([
					'status' => 'downloading',
					'file' => 'complete',
					'progress' => 100,
				]);
			}

			// Verify download completeness
			$actualSize = $this->getFolderSize($folder);
			$expectedSize = $metadata['size'];

			// Allow 10% variance due to compression differences
			$variance = abs($actualSize - $expectedSize) / $expectedSize;
			if ($variance > 0.1) {
				$this->logger->warning('[Scribe] Downloaded size differs from expected', [
					'modelId' => $modelId,
					'expected' => $expectedSize,
					'actual' => $actualSize,
					'variance' => round($variance * 100, 2) . '%',
				]);
			}

		} catch (NotPermittedException $e) {
			$this->logger->error('[Scribe] Permission denied during download', [
				'modelId' => $modelId,
				'exception' => $e->getMessage(),
			]);
			throw new RuntimeException('Permission denied accessing model storage', 0, $e);
		} catch (RuntimeException $e) {
			$this->logger->error('[Scribe] Download failed', [
				'modelId' => $modelId,
				'exception' => $e->getMessage(),
			]);
			throw $e;
		}
	}

	/**
	 * Serve a model file for the transcription worker
	 *
	 * @param string $modelId The model identifier
	 * @param string $filename The file to serve
	 * @return FileDisplayResponse HTTP response with file content
	 * @throws InvalidArgumentException If model ID or filename is invalid
	 * @throws RuntimeException If file is not found or cannot be read
	 */
	public function serveModelFile(string $modelId, string $filename): FileDisplayResponse {
		// Validate model ID
		if (!isset(self::MODELS[$modelId])) {
			throw new InvalidArgumentException(
				sprintf('Invalid model ID "%s"', $modelId)
			);
		}

		// Validate filename
		$metadata = self::MODELS[$modelId];
		if (!in_array($filename, $metadata['files'], true)) {
			throw new InvalidArgumentException(
				sprintf('Invalid file "%s" for model "%s"', $filename, $modelId)
			);
		}

		// Sanitize filename to prevent path traversal
		if (str_contains($filename, '..') || str_contains($filename, '\\')) {
			throw new InvalidArgumentException('Invalid filename');
		}

		try {
			$modelsFolder = $this->getModelsFolder();
			$folderName = $this->modelIdToFolderName($modelId);

			try {
				$folder = $modelsFolder->getFolder($folderName);

				// Handle subdirectories in filename (e.g., 'onnx/model.onnx')
				if (strpos($filename, '/') !== false) {
					$dirPath = dirname($filename);
					$fileName = basename($filename);
					$subfolder = $folder->getFolder($dirPath);
					$file = $subfolder->getFile($fileName);
				} else {
					$file = $folder->getFile($filename);
				}

				$this->logger->debug('[Scribe] Serving model file', [
					'modelId' => $modelId,
					'file' => $filename,
					'size' => $file->getSize(),
				]);

				// Create response with proper headers
				$response = new FileDisplayResponse($file);
				$response->addHeader('Content-Type', $this->getMimeType($filename));
				$response->addHeader('Content-Length', (string)$file->getSize());
				$response->addHeader('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year
				$response->addHeader('X-Content-Type-Options', 'nosniff');

				return $response;

			} catch (NotFoundException $e) {
				$this->logger->warning('[Scribe] Model file not found', [
					'modelId' => $modelId,
					'file' => $filename,
				]);
				throw new RuntimeException(
					sprintf('Model file "%s" not found. Please download the model first.', $filename),
					0,
					$e
				);
			}
		} catch (NotPermittedException $e) {
			$this->logger->error('[Scribe] Permission denied serving model file', [
				'modelId' => $modelId,
				'file' => $filename,
				'exception' => $e->getMessage(),
			]);
			throw new RuntimeException('Permission denied accessing model file', 0, $e);
		}
	}

	/**
	 * Get the models folder from app data
	 *
	 * @return \OCP\Files\Folder|\OC\Files\SimpleFS\SimpleFolder The models folder
	 * @throws NotPermittedException If folder cannot be accessed
	 * @throws NotFoundException If folder cannot be created
	 */
	private function getModelsFolder() {
		try {
			$folder = $this->appData->getFolder(self::MODELS_FOLDER);
		} catch (NotFoundException $e) {
			// Create models folder if it doesn't exist
			$folder = $this->appData->newFolder(self::MODELS_FOLDER);
		}

		return $folder;
	}

	/**
	 * Convert model ID to folder name
	 *
	 * @param string $modelId The model ID (e.g., 'xenova/whisper-base')
	 * @return string The folder name (e.g., 'xenova-whisper-base')
	 */
	private function modelIdToFolderName(string $modelId): string {
		return str_replace('/', '-', $modelId);
	}

	/**
	 * Build HuggingFace download URL
	 *
	 * @param string $modelId The model ID
	 * @param string $revision The revision (branch/tag)
	 * @param string $filename The file to download
	 * @return string The complete URL
	 */
	private function buildHuggingFaceUrl(string $modelId, string $revision, string $filename): string {
		return sprintf(
			'%s/%s/resolve/%s/%s',
			self::HUGGINGFACE_BASE_URL,
			$modelId,
			$revision,
			$filename
		);
	}

	/**
	 * Download a file from URL using curl
	 *
	 * @param string $url The URL to download from
	 * @param callable|null $progress Optional progress callback
	 * @return string The downloaded content
	 * @throws RuntimeException If download fails
	 */
	private function downloadFile(string $url, ?callable $progress = null): string {
		$ch = curl_init($url);

		if ($ch === false) {
			throw new RuntimeException('Failed to initialize curl');
		}

		// Configure curl
		curl_setopt_array($ch, [
			CURLOPT_RETURNTRANSFER => true,
			CURLOPT_FOLLOWLOCATION => true,
			CURLOPT_MAXREDIRS => 5,
			CURLOPT_TIMEOUT => self::DOWNLOAD_TIMEOUT,
			CURLOPT_CONNECTTIMEOUT => self::CONNECT_TIMEOUT,
			CURLOPT_FAILONERROR => false, // Handle HTTP errors manually
			CURLOPT_SSL_VERIFYPEER => true,
			CURLOPT_SSL_VERIFYHOST => 2,
		]);

		// Track progress if callback provided
		if ($progress !== null) {
			curl_setopt_array($ch, [
				CURLOPT_NOPROGRESS => false,
				CURLOPT_PROGRESSFUNCTION => function ($resource, $downloadSize, $downloaded, $uploadSize, $uploaded) use ($progress) {
					if ($downloadSize > 0) {
						$progress(($downloaded / $downloadSize) * 100);
					}
					return 0; // Continue download
				},
			]);
		}

		$content = curl_exec($ch);

		if ($content === false) {
			$error = curl_error($ch);
			$errno = curl_errno($ch);
			curl_close($ch);
			throw new RuntimeException(
				sprintf('Download failed: %s (errno: %d)', $error, $errno),
				$errno
			);
		}

		$httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
		curl_close($ch);

		if ($httpCode >= 400) {
			throw new RuntimeException(
				sprintf('Download failed with HTTP code %d', $httpCode),
				$httpCode
			);
		}

		if (empty($content)) {
			throw new RuntimeException('Downloaded content is empty');
		}

		return $content;
	}

	/**
	 * Calculate total size of a folder recursively
	 *
	 * @param \OCP\Files\Folder|\OC\Files\SimpleFS\SimpleFolder $folder The folder to calculate size for
	 * @return int Total size in bytes
	 */
	private function getFolderSize($folder): int {
		$size = 0;

		foreach ($folder->getDirectoryListing() as $node) {
			if ($node instanceof \OCP\Files\File || $node instanceof \OC\Files\SimpleFS\SimpleFile) {
				$size += $node->getSize();
			} elseif ($node instanceof \OCP\Files\Folder || $node instanceof \OC\Files\SimpleFS\SimpleFolder) {
				$size += $this->getFolderSize($node);
			}
		}

		return $size;
	}

	/**
	 * Get MIME type for a filename
	 *
	 * @param string $filename Filename
	 * @return string MIME type
	 */
	private function getMimeType(string $filename): string {
		$extension = strtolower(pathinfo($filename, PATHINFO_EXTENSION));

		return match ($extension) {
			'onnx' => 'application/octet-stream',
			'json' => 'application/json',
			'bin' => 'application/octet-stream',
			'txt' => 'text/plain',
			default => 'application/octet-stream',
		};
	}
}
