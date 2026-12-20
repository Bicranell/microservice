<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class AssignRequestId
{
    public function handle(Request $request, Closure $next): Response
    {
        $incoming = (string) $request->header('X-Request-Id', '');

        $requestId = preg_match('/^[A-Za-z0-9._-]{8,64}\z/', $incoming) === 1
            ? $incoming
            : (string) Str::uuid();

        $request->attributes->set('request_id', $requestId);

        Log::withContext(['requestId' => $requestId]);

        $started = microtime(true);

        $response = $next($request);

        $response->headers->set('X-Request-Id', $requestId);

        Log::log($request->is('health') ? 'debug' : 'info', 'request selesai', [
            'method' => $request->method(),
            'path' => '/' . ltrim($request->path(), '/'),
            'status' => $response->getStatusCode(),
            'ms' => (int) round((microtime(true) - $started) * 1000),
        ]);

        return $response;
    }
}
