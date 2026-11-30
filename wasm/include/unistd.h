#pragma once
#include "stddef.h"
static inline long readlink(const char *p, char *b, size_t n) { (void)p; (void)b; (void)n; return -1; }
