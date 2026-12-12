CREATE TABLE "valo_page_timings" (
	"day" date NOT NULL,
	"page" text NOT NULL,
	"device" text NOT NULL,
	"measure" text NOT NULL,
	"bucket" smallint NOT NULL,
	"visits" integer NOT NULL,
	CONSTRAINT "valo_page_timings_day_page_device_measure_bucket_pk" PRIMARY KEY("day","page","device","measure","bucket"),
	CONSTRAINT "valo_page_timings_page_check" CHECK ("valo_page_timings"."page" ~ '^/[a-z]{0,20}(/[*])?$'),
	CONSTRAINT "valo_page_timings_device_check" CHECK ("valo_page_timings"."device" IN ('phone', 'computer')),
	CONSTRAINT "valo_page_timings_measure_check" CHECK ("valo_page_timings"."measure" IN ('lcp', 'inp', 'cls')),
	CONSTRAINT "valo_page_timings_bucket_check" CHECK ("valo_page_timings"."bucket" BETWEEN 0 AND 8),
	CONSTRAINT "valo_page_timings_visits_check" CHECK ("valo_page_timings"."visits" > 0)
);
