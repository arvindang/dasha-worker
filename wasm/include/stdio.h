#pragma once
#include "stddef.h"
/* Files never open: Moshier mode needs no data files. */
typedef struct _FILE FILE;
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
#define EOF (-1)
#define BUFSIZ 8192
extern FILE *stdout, *stderr;
typedef long off_t;
FILE *fopen(const char*, const char*); int fclose(FILE*);
char *fgets(char*, int, FILE*); size_t fread(void*, size_t, size_t, FILE*);
int fseek(FILE*, long, int); int fseeko(FILE*, off_t, int); long ftell(FILE*); off_t ftello(FILE*); void rewind(FILE*);
int puts(const char*); int printf(const char*, ...); int fprintf(FILE*, const char*, ...); int sprintf(char*, const char*, ...); int fputs(const char*, FILE*);
int fflush(FILE*);
