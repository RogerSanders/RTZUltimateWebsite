cmake_minimum_required(VERSION 3.21)
project(rtz_classic_browser_runtime)
set(EMU "${CMAKE_CURRENT_LIST_DIR}/../../.vendor-src/emulators")
add_subdirectory("${EMU}" emulators)

# As with the X build, use complete Asyncify analysis rather than upstream's
# incomplete hand-maintained suspension allowlist. This is a separate target.
get_target_property(CLASSIC_LINK_OPTIONS wdosbox LINK_OPTIONS)
list(FILTER CLASSIC_LINK_OPTIONS EXCLUDE REGEX "ASYNCIFY_WHITELIST")
set_property(TARGET wdosbox PROPERTY LINK_OPTIONS "${CLASSIC_LINK_OPTIONS}")

# The added ReelMagic code relies on C++ throw/catch for ordinary API errors
# (e.g. RTZ closing A/V child handles after their master). Upstream classic
# omits exception catching by default. Use the same native Wasm EH ABI as X,
# consistently across the C++ call chain and final link, not JS-style throws.
if(EMSCRIPTEN)
    target_compile_options(libdosbox-core PUBLIC
        "$<$<COMPILE_LANGUAGE:CXX>:-fwasm-exceptions>"
        "$<$<COMPILE_LANGUAGE:CXX>:-sWASM_LEGACY_EXCEPTIONS=1>")
    target_link_options(wdosbox PRIVATE -fwasm-exceptions -sWASM_LEGACY_EXCEPTIONS=1)
endif()

# Share the same signature/state-validated MADE adapter used by DOSBox-X.
set(RTZ_MOUSE "${CMAKE_CURRENT_LIST_DIR}/../made-mouse.cpp")
target_sources(libdosbox-core PRIVATE "${RTZ_MOUSE}")
target_include_directories(libdosbox-core PUBLIC "${CMAKE_CURRENT_LIST_DIR}/../reelmagic/include")
target_compile_definitions(libdosbox-core PUBLIC RTZ_BROWSER_MOUSE=1)

# Same pinned Munt library and quality settings, with a small classic MIDI API bridge.
set(MT32 "${EMU}/native/dosbox-x/src/libs/mt32")
file(GLOB MT32_SOURCES CONFIGURE_DEPENDS "${MT32}/*.cpp" "${MT32}/c_interface/*.cpp"
     "${MT32}/sha1/*.cpp" "${MT32}/srchelper/srctools/src/*.cpp")
list(APPEND MT32_SOURCES "${MT32}/srchelper/InternalResampler.cpp")
target_sources(libdosbox PRIVATE ${MT32_SOURCES} "${CMAKE_CURRENT_LIST_DIR}/midi-mt32.cpp")
target_include_directories(libdosbox PRIVATE "${MT32}")
target_include_directories(libdosbox-core PUBLIC "${CMAKE_CURRENT_LIST_DIR}")
target_compile_definitions(libdosbox PRIVATE MT32EMU_EXPORTS_TYPE=1
    MT32EMU_WITH_INTERNAL_RESAMPLER=1 MT32EMU_WITH_STD_SNPRINTF=1)
target_compile_definitions(libdosbox-core PUBLIC RTZ_CLASSIC_MT32=1 RTZ_CLASSIC_REELMAGIC=1)

# Share the tested donor files with X. RTZ_CLASSIC_REELMAGIC selects classic's
# BGRX renderer input at the pixel boundary; decoder/audio code stays shared.
set(RM "${CMAKE_CURRENT_LIST_DIR}/../reelmagic")
set(RM_SOURCES "${RM}/src/reelmagic_driver.cpp" "${RM}/src/reelmagic_player.cpp"
    "${RM}/src/reelmagic_videomixer.cpp")
target_sources(libdosbox PRIVATE ${RM_SOURCES} "${CMAKE_CURRENT_LIST_DIR}/reelmagic-compat.cpp")
target_include_directories(libdosbox PRIVATE "${EMU}/native/dosbox/src/gui")
set_source_files_properties(${RM_SOURCES} TARGET_DIRECTORY libdosbox
    PROPERTIES COMPILE_OPTIONS "-include;${CMAKE_CURRENT_LIST_DIR}/reelmagic-compat.h")
