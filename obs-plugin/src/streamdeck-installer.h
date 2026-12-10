/*
 * SPDX-License-Identifier: GPL-2.0-only
 */

#pragma once

/*
 * Offers to install the bundled Stream Deck plugin. Windows and macOS only,
 * since Stream Deck runs nowhere else; elsewhere these are no-ops.
 */
#if defined(_WIN32) || defined(__APPLE__)
void obsx_streamdeck_installer_init(void);
void obsx_streamdeck_installer_free(void);
#else
static inline void obsx_streamdeck_installer_init(void) {}
static inline void obsx_streamdeck_installer_free(void) {}
#endif
