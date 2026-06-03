import axios from 'axios';
window.axios = axios;

window.axios.defaults.headers.common['X-Requested-With'] = 'XMLHttpRequest';
window.axios.defaults.headers.common['X-CSRF-TOKEN'] = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');

/**
 * Custom Axios Interceptor for retrying failed requests
 */
window.axios.interceptors.response.use(
    response => response,
    async error => {
        const config = error.config;

        // If config does not exist or retry option is not set, reject
        if (!config || !config.retry) {
            return Promise.reject(error);
        }

        // Set the variable for keeping track of the retry count
        config.__retryCount = config.__retryCount || 0;

        // Check if we've maxed out the total number of retries
        if (config.__retryCount >= (config.retryCount || 3)) {
            console.error(`Axios: Max retries (${config.retryCount || 3}) reached for ${config.url}. Giving up.`, error);
            return Promise.reject(error);
        }

        config.__retryCount += 1;
        console.warn(`Axios: Retrying request to ${config.url} (attempt ${config.__retryCount}/${config.retryCount || 3})...`);
        
        // Create a promise that waits based on exponential backoff (1s, 2s, 4s...)
        const backoff = new Promise(resolve => {
            setTimeout(() => resolve(), config.retryDelay || 1000 * Math.pow(2, config.__retryCount - 1));
        });

        await backoff;
        return window.axios(config);
    }
);

/**
 * Echo exposes an expressive API for subscribing to channels and listening
 * for events that are broadcast by Laravel. Echo and event broadcasting
 * allow your team to quickly build robust real-time web applications.
 */

import './echo';
