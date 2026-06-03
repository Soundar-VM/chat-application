<?php

use Illuminate\Support\Facades\Broadcast;

/*
|--------------------------------------------------------------------------
| Broadcast Channels
|--------------------------------------------------------------------------
|
| Here you may register all of the event broadcasting channels that your
| application supports. The given channel authorization callbacks are
| used to check if an authenticated user can listen to the channel.
|
| Note: In Laravel 11, the logged-in user instance is automatically passed as $user.
*/

// Rules for the private call signaling channels (user.X)
Broadcast::channel('user.{id}', function ($user, $id) {
    return (int) $user->id === (int) $id;
});

// Rules for the private chat box streams (chat.X.Y)
Broadcast::channel('chat.{userOneId}.{userTwoId}', function ($user, $userOneId, $userTwoId) {
    // Only allow the user into the private channel if their ID matches userOneId or userTwoId
    return (int) $user->id === (int) $userOneId || (int) $user->id === (int) $userTwoId;
});