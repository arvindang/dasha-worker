#pragma once
#include "stddef.h"
void *malloc(size_t); void *calloc(size_t, size_t); void *realloc(void*, size_t); void free(void*);
double atof(const char*); int atoi(const char*); long atol(const char*); int abs(int); char *getenv(const char*);
void qsort(void*, size_t, size_t, int (*)(const void*, const void*));
void *bsearch(const void*, const void*, size_t, size_t, int (*)(const void*, const void*));
