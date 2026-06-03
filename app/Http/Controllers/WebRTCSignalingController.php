<?php

namespace App\Http\Controllers;

use App\Events\WebRTCSignal;
use Illuminate\Http\Request;

class WebRTCSignalingController extends Controller
{
    public function signal(Request $request)
    {
        // Broadcast the signal data to the recipient's private channel
        broadcast(new WebRTCSignal($request->all()))->toOthers();

        return response()->json(['status' => 'Signal sent']);
    }
}