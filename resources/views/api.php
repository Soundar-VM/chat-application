<?php

use App\Http\Controllers\WebRTCSignalingController;
use Illuminate\Support\Facades\Route;

Route::middleware('auth:sanctum')->group(function () {
    Route::post('/webrtc/signal', [WebRTCSignalingController::class, 'signal']);
});