<?php

namespace App\Services;

use App\Exceptions\ProductServiceUnavailable;
use Exception;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\Http;
use Throwable;

class ProductClient
{
    private const RETRYABLE = [408, 429, 502, 503, 504];
    public function exists(int $productId): bool
    {
        try {
            $response = Http::baseUrl(config('services.product.url'))
                ->withHeaders(array_filter([
                    'X-Request-Id' => request()->attributes->get('request_id')
                ]))
                ->timeout(1)
                ->retry(
                    2,
                    fn(int $attempt, Exception $exception) => $attempt * 100,
                    fn(Throwable $exception) => $this->shouldRetry($exception),
                    throw: false,
                )
                ->get("/products/{$productId}");
        } catch (ConnectionException $exception) {
            throw new ProductServiceUnavailable('product-service tidak menjawab', 0, $exception);
        }
        if ($response->successful()) {
            return true;
        }
        if ($response->status() === 404) {
            return false;
        }
        throw new ProductServiceUnavailable(
            "product-service menjawab {$response->status()}"
        );
    }
    private function shouldRetry(Throwable $exception): bool
    {
        if ($exception instanceof ConnectionException) {
            return true;
        }
        return $exception instanceof RequestException
            && in_array($exception->response->status(), self::RETRYABLE, true);
    }
}
