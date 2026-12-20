cmake_minimum_required(VERSION 3.21)
project(rtz_browser_runtime)
set(EMU "${CMAKE_CURRENT_LIST_DIR}/../.vendor-src/emulators")
add_subdirectory("${EMU}" emulators)

# The upstream npm build excludes these already-vendored Munt sources.
set(MT32 "${EMU}/native/dosbox-x/src/libs/mt32")
file(GLOB MT32_SOURCES CONFIGURE_DEPENDS "${MT32}/*.cpp" "${MT32}/c_interface/*.cpp"
     "${MT32}/sha1/*.cpp" "${MT32}/srchelper/srctools/src/*.cpp")
list(APPEND MT32_SOURCES "${MT32}/srchelper/InternalResampler.cpp")
target_sources(libdosbox-x-jsdos PRIVATE ${MT32_SOURCES})
target_include_directories(libdosbox-x-jsdos PRIVATE "${MT32}")
target_compile_definitions(libdosbox-x-jsdos PRIVATE C_MT32=1
     MT32EMU_EXPORTS_TYPE=1 MT32EMU_WITH_INTERNAL_RESAMPLER=1 MT32EMU_WITH_STD_SNPRINTF=1)

# Jon Dennis's GPL ReelMagic device, adapted only at DOSBox-X's API boundary.
target_sources(libdosbox-x-jsdos PRIVATE
    "${CMAKE_CURRENT_LIST_DIR}/reelmagic/src/reelmagic_driver.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/reelmagic/src/reelmagic_player.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/reelmagic/src/reelmagic_videomixer.cpp")
target_include_directories(libdosbox-x-jsdos PRIVATE "${CMAKE_CURRENT_LIST_DIR}/reelmagic/include")
target_compile_definitions(libdosbox-x-jsdos PRIVATE JSDOS_REELMAGIC=1)

target_sources(libdosbox-x-jsdos PRIVATE "${CMAKE_CURRENT_LIST_DIR}/made-mouse.cpp")
