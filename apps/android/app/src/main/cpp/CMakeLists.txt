cmake_minimum_required(VERSION 3.22.1)
project(mixstream_discord LANGUAGES CXX)

find_package(discord_partner_sdk REQUIRED CONFIG)
add_library(mixstream_discord SHARED discord_presence.cpp)
target_compile_features(mixstream_discord PRIVATE cxx_std_17)
target_link_libraries(mixstream_discord PRIVATE discord_partner_sdk::discord_partner_sdk)
